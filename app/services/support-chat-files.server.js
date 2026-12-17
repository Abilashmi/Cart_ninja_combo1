/**
 * Files attached to support chat messages (screenshots, PDFs), kept on the
 * server's disk: the Fly volume (/data/support-files; the app runs on one
 * machine), else ./.support-files in development; SUPPORT_FILES_DIR overrides.
 * Never served directly: routes/api.support-chat.jsx (the store whose chat it
 * is) and routes/internal.chat_.api.jsx (the team) read them and send them
 * with their own safe headers. Rules in utils/support-chat.shared.js.
 */
import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import {
  CHAT_FILE_BYTES, CHAT_FILE_TYPES, CHAT_FILES_MAX, cleanFileName, sniffFileType,
} from '../utils/support-chat.shared.js';

export const filesDir = (deps = {}) => deps.filesDir
  || process.env.SUPPORT_FILES_DIR
  || (fs.existsSync('/data') ? '/data/support-files' : path.join(process.cwd(), '.support-files'));

const refuse = (message) => Object.assign(new Error(message), { code: 'file' });

/**
 * Checks the files of one message: [{ name, bytes }] (bytes = Buffer / Uint8Array).
 * Throws an error with code 'file' and a sentence for the merchant when something is wrong.
 * Returns [{ name, bytes, mime, ext, size }].
 */
export function checkUploads(files) {
  const list = (Array.isArray(files) ? files : []).filter((f) => f && f.bytes);
  if (list.length > CHAT_FILES_MAX) throw refuse(`You can attach up to ${CHAT_FILES_MAX} files to a message.`);
  return list.map((f) => {
    const size = f.bytes.length;
    if (size > CHAT_FILE_BYTES) throw refuse(`"${cleanFileName(f.name, 'x')}" is too large. Files can be up to ${Math.round(CHAT_FILE_BYTES / 1048576)} MB.`);
    const mime = sniffFileType(f.bytes.subarray ? f.bytes.subarray(0, 16) : f.bytes.slice(0, 16));
    if (!mime) throw refuse('Only PNG, JPG, WebP, GIF or PDF files can be attached.');
    const ext = CHAT_FILE_TYPES[mime];
    return { name: cleanFileName(f.name, ext), bytes: f.bytes, mime, ext, size };
  });
}

const fileFor = (dir, convId, id, mime) => path.join(dir, String(Number(convId)), `${id}.${CHAT_FILE_TYPES[mime]}`);

/**
 * A request's body: JSON, or a multipart form (the fields as strings, `files` = up to 3 files read into
 * [{ name, bytes }]). Returns { body, files } or throws code 'file' when the files are too many / too big
 * (checked before reading them into memory).
 */
export async function readRequest(request) {
  if (!(request.headers.get('content-type') || '').includes('multipart/form-data')) {
    return { body: await request.json().catch(() => ({})), files: [] };
  }
  const form = await request.formData().catch(() => null);
  const body = form ? Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === 'string')) : {};
  const picked = form ? form.getAll('files').filter((f) => f && typeof f === 'object' && typeof f.arrayBuffer === 'function') : [];
  if (picked.length > CHAT_FILES_MAX || picked.some((f) => f.size > CHAT_FILE_BYTES)) throw refuse('Files can be up to 5 MB each, 3 per message.');
  const files = await Promise.all(picked.map(async (f) => ({ name: f.name, bytes: Buffer.from(await f.arrayBuffer()) })));
  return { body, files };
}

/** Writes checked uploads for a chat. Returns what goes in support_chat_messages.files: [{ id, name, mime, size }]. */
export async function saveFiles(convId, uploads, deps = {}) {
  const dir = filesDir(deps);
  const saved = [];
  try {
    await fs.promises.mkdir(path.join(dir, String(Number(convId))), { recursive: true });
    for (const u of uploads) {
      const id = crypto.randomBytes(12).toString('hex');
      await fs.promises.writeFile(fileFor(dir, convId, id, u.mime), u.bytes, { mode: 0o640 });
      saved.push({ id, name: u.name, mime: u.mime, size: u.size });
    }
  } catch (e) {
    await deleteFiles(convId, saved, deps);
    throw e;
  }
  return saved;
}

export async function deleteFiles(convId, files, deps = {}) {
  const dir = filesDir(deps);
  await Promise.all((files || []).map((f) => fs.promises.unlink(fileFor(dir, convId, f.id, f.mime)).catch(() => {})));
}

/** The bytes of a stored file ({ id, mime } from the message), or null when gone. */
export async function readFile(convId, file, deps = {}) {
  try { return await fs.promises.readFile(fileFor(filesDir(deps), convId, file.id, file.mime)); } catch { return null; }
}

/** The answer for a file: the right type, inline for pictures, a download for PDFs, and headers that stop a browser running it. */
export function fileResponse(file, bytes, extraHeaders = {}) {
  const image = file.mime.startsWith('image/');
  const ascii = file.name.replace(/[^A-Za-z0-9._-]+/g, '_');
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': file.mime,
      'Content-Length': String(bytes.length),
      'Content-Disposition': `${image ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, max-age=3600',
      'X-Robots-Tag': 'noindex',
      ...extraHeaders,
    },
  });
}

/** Removes every file of a chat (the store's shop/redact; the chat rows are deleted by the PHP side). */
export async function deleteChatDir(convId, deps = {}) {
  await fs.promises.rm(path.join(filesDir(deps), String(Number(convId))), { recursive: true, force: true });
}
