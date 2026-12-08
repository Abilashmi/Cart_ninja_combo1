import React, { createContext, useContext, useState } from 'react';
import { codButtonColors, codButtonType } from './cod/codButtonLook';
import { codPriceValues, fillPriceTags, hasPriceTags } from '../utils/price-tags.shared.js';

// BRIX COD Checkout: when a provider supplies { onCod }, the bar shows a
// Cash on Delivery button next to Checkout. Provided by the storefront combo
// iframe (preview.$templateId.jsx, once the parent page confirms COD is on)
// and by the builder preview (display only). A context instead of a prop so
// the four layout components between here and those pages stay unchanged.
export const ComboCodContext = createContext(null);

export const CdoPreviewBar = ({
  config,
  selectedProducts,
  totalPrice,
  finalPrice,
  isMobile,
  loading,
  currencySymbol = '$',
  onCheckoutClick,
  onResetClick,
}) => {
  const [isCartDrawerOpen, setIsCartDrawerOpen] = useState(false);
  const cod = useContext(ComboCodContext);
  if (!config.show_preview_bar) return null;

  const maxSel = parseInt(config.max_products) || 5;
  const previewGap = config.preview_item_gap ?? 12;
  const previewShape = config.preview_item_shape || 'circle';
  const previewFontWeight = config.preview_font_weight || 600;
  const cartLineMap = selectedProducts.reduce((acc, item) => {
    const variantId = item?.variantId;
    const qty = Number(item?.quantity) || 0;
    if (!variantId || qty <= 0) return acc;
    const key = String(variantId).split('/').pop();
    if (!key) return acc;
    acc[key] = (acc[key] || 0) + qty;
    return acc;
  }, {});
  const cartLines = Object.entries(cartLineMap);
  const cartPath = cartLines.length
    ? `/cart/${cartLines.map(([id, qty]) => `${id}:${qty}`).join(',')}`
    : null;
  const drawerItems = selectedProducts.filter(
    (item) => (Number(item?.quantity) || 0) > 0
  );
  const canOpenDrawer = drawerItems.length > 0;

  const handleAddToCart = () => {
    if (!canOpenDrawer || loading) return;
    setIsCartDrawerOpen(true);
  };

  const handleCheckoutClick = () => {
    if (loading || !canOpenDrawer) return;

    const shopDomain = config?.shop_domain || window?.Shopify?.shop;

    const templateName = config?.template_name || 'unknown';

    const templateId = config?.template_id || templateName;

    // Build cart lines (you already have cartLineMap)
    const cartLines = Object.entries(cartLineMap);
    if (!cartLines.length) return;

    // Shopify cart URL with combo note + attributes so the webhook saves the order
    const cartParams =
      `?note=comboforge` +
      `&attributes[combo_source]=combo-builder` +
      `&attributes[combo_template]=${encodeURIComponent(templateName)}`;
    const cartUrl = `/cart/${cartLines
      .map(([id, qty]) => `${id}:${qty}`)
      .join(',')}${cartParams}`;

    const checkoutUrl = encodeURIComponent(
      `${window.location.origin}${cartUrl}`
    );

    // Final tracking + redirect URL
    const trackingUrl =
      `https://int.thebrix.io/clicks.php?` +
      `shop_domain=${shopDomain}` +
      `&template_name=${encodeURIComponent(templateName)}` +
      `&template_id=${templateId}` +
      `&page_url=${encodeURIComponent(window.location.href)}` +
      `&redirect_url=${checkoutUrl}`;

    console.log('[TRACK + REDIRECT]', trackingUrl);

    window.location.href = trackingUrl;
  };

  const shapeStyles = (size) => ({
    width: size,
    height: size,
    borderRadius: previewShape === 'circle' ? '50%' : '8px',
    border: `2px solid ${config.preview_item_border_color || '#eee'}`,
    background: config.preview_item_color || '#fff',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transition: 'all 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275)',
    flexShrink: 0,
    overflow: 'hidden',
  });

  const baseSize = config.preview_item_size || (isMobile ? 40 : 48);
  const hasDiscount = finalPrice < totalPrice;

  return (
    <div
      style={{
        width: `${config.preview_bar_width || 100}%`,
        margin: '40px auto 10px',
        position: config.inline_preview_sticky ? 'sticky' : 'relative',
        bottom: config.inline_preview_sticky ? 10 : 'auto',
        zIndex: config.inline_preview_sticky ? 999 : 1,
      }}
    >
      <div
        style={{
          background:
            config.layout === 'layout4'
              ? 'rgba(255, 255, 255, 0.7)'
              : config.preview_bar_bg || '#fff',
          backdropFilter:
            config.layout === 'layout4' || config.inline_preview_sticky
              ? 'blur(10px)'
              : 'none',
          WebkitBackdropFilter:
            config.layout === 'layout4' || config.inline_preview_sticky
              ? 'blur(10px)'
              : 'none',
          color: config.preview_bar_text_color || '#333',
          borderRadius: config.preview_border_radius || 12,
          padding: config.preview_bar_padding || 20,
          minHeight: config.preview_bar_height || 90,
          width: '100%',
          boxSizing: 'border-box',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          gap: 0,
          border:
            config.layout === 'layout4' || config.inline_preview_sticky
              ? '1px solid rgba(0, 0, 0, 0.05)'
              : '1px solid #eee',
          boxShadow: config.inline_preview_sticky
            ? '0 -8px 30px rgba(0,0,0,0.12)'
            : '0 4px 12px rgba(0,0,0,0.05)',
        }}
      >
        {loading && (
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: '100%',
              background: 'rgba(255,255,255,0.7)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 10,
            }}
          >
            <span style={{ fontWeight: 600, fontSize: 18 }}>Loading...</span>
          </div>
        )}
        <div
          className={`cdo-preview-bar-inner ${isMobile ? 'is-mobile' : ''}`}
          style={{
            display: 'flex',
            flexDirection: 'column',
            width: '100%',
            gap: isMobile ? '12px' : '15px',
            position: 'relative',
          }}
        >
          {/* Header Row: Title & Motivation */}
          {(config.preview_bar_title || config.preview_motivation_text) && (
            <div
              style={{
                display: 'flex',
                flexDirection: isMobile ? 'column' : 'row',
                justifyContent: 'space-between',
                alignItems: isMobile ? 'center' : 'flex-end',
                width: '100%',
                borderBottom: '1px solid rgba(0,0,0,0.05)',
                paddingBottom: '10px',
                marginBottom: '5px',
              }}
            >
              {config.preview_bar_title && (
                <div
                  style={{
                    fontSize: config.preview_bar_title_size || 16,
                    color:
                      config.preview_bar_title_color ||
                      config.preview_bar_text_color ||
                      '#333',
                    fontWeight: '800',
                    textAlign: isMobile ? 'center' : 'left',
                  }}
                >
                  {config.preview_bar_title}
                </div>
              )}
              {(() => {
                const totalItems = selectedProducts.reduce(
                  (sum, p) => sum + (p.quantity || 0),
                  0
                );
                const remaining = Math.max(0, maxSel - totalItems);
                const isUnlocked = totalItems >= maxSel;

                const motivationText = isUnlocked
                  ? config.preview_motivation_unlocked_text ||
                    'Discount Unlocked!'
                  : (
                      config.preview_motivation_text ||
                      'Add {{remaining}} more for discount!'
                    ).replace('{{remaining}}', remaining);

                return (
                  <div
                    style={{
                      fontSize: config.preview_motivation_size || 13,
                      color:
                        config.preview_motivation_color ||
                        (isUnlocked ? '#28a745' : '#666'),
                      fontWeight: '600',
                      textAlign: isMobile ? 'center' : 'right',
                    }}
                  >
                    {motivationText}
                  </div>
                );
              })()}
            </div>
          )}

          <div
            style={{
              display: 'flex',
              flexDirection: isMobile ? 'column' : 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              width: '100%',
              gap: isMobile ? '20px' : '15px',
            }}
          >
            {/* Column 1: Product Images */}
            <div
              className="cdo-preview-bar-shapes"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: previewGap,
                flexShrink: 0,
                maxWidth: '100%',
                overflowX: 'auto',
                scrollbarWidth: 'none',
                justifyContent: isMobile ? 'center' : 'flex-start',
                width: isMobile ? '100%' : 'auto',
              }}
            >
              {(() => {
                const flattenedProducts = selectedProducts.flatMap((p) =>
                  Array(p.quantity || 0).fill(p)
                );
                return [...Array(maxSel)].map((_, i) => {
                  const item = flattenedProducts[i];
                  const shape = shapeStyles(baseSize);
                  return (
                    <div
                      key={i}
                      className={!item ? 'cdo-preview-bar-shape-empty' : ''}
                      style={{
                        ...shape,
                        border: item
                          ? `2px solid ${config.preview_item_border_color || '#000'}`
                          : '2px dashed #ccc',
                        boxShadow: item ? '0 2px 8px rgba(0,0,0,0.08)' : 'none',
                        transform: item ? 'scale(1.05)' : 'scale(1)',
                      }}
                    >
                      {item ? (
                        <img
                          src={item.image}
                          style={{
                            width: '100%',
                            height: '100%',
                            objectFit: 'cover',
                            borderRadius: 'inherit',
                          }}
                          alt="selected"
                        />
                      ) : (
                        <span
                          style={{ fontSize: baseSize * 0.5, color: '#bbb' }}
                        >
                          +
                        </span>
                      )}
                    </div>
                  );
                });
              })()}
            </div>

            {/* Column 2: Price and Buttons */}
            <div
              className="cdo-preview-bar-info"
              style={{
                display: 'flex',
                flexDirection: isMobile ? 'column' : 'row',
                alignItems: 'center',
                gap: isMobile ? '15px' : '20px',
                width: isMobile ? '100%' : 'auto',
              }}
            >
              <div
                className="cdo-preview-bar-prices"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: isMobile ? 'center' : 'flex-start',
                  justifyContent: 'center',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                  width: isMobile ? '100%' : 'auto',
                }}
              >
                {hasDiscount && (
                  <span
                    style={{
                      fontSize: config.original_price_size || 14,
                      color: config.preview_original_price_color || '#999',
                      textDecoration: 'line-through',
                      lineHeight: 1,
                    }}
                  >
                    Total: {currencySymbol}{totalPrice.toFixed(2)}
                  </span>
                )}
                <span
                  style={{
                    fontSize: config.discounted_price_size || 18,
                    color:
                      config.preview_discount_price_color ||
                      config.selection_highlight_color ||
                      '#000',
                    fontWeight: 800,
                    marginTop: hasDiscount ? '4px' : '0',
                    lineHeight: 1,
                  }}
                >
                  Final: {currencySymbol}{finalPrice.toFixed(2)}
                </span>
              </div>

              <div
                className="cdo-preview-bar-buttons"
                style={{
                  display: 'flex',
                  flexDirection: 'row',
                  gap: '10px',
                  alignItems: 'center',
                  width: isMobile ? '100%' : 'auto',
                  justifyContent: isMobile ? 'space-between' : 'flex-end',
                }}
              >
                {config.show_reset_btn !== false && (
                  <button
                    type="button"
                    onClick={onResetClick}
                    style={{
                      flex: isMobile ? 1 : 'none',
                      width: isMobile ? '100%' : 'auto',
                      background: config.preview_reset_btn_bg || '#ff4d4d',
                      color: config.preview_reset_btn_text_color || '#fff',
                      border: 'none',
                      padding: '10px 20px',
                      borderRadius: config.preview_border_radius || 6,
                      fontWeight: 700,
                      cursor: loading ? 'not-allowed' : 'pointer',
                      minHeight: isMobile ? '48px' : 'auto',
                      fontSize: isMobile ? '13px' : 'inherit',
                      opacity: loading ? 0.6 : 1,
                    }}
                    disabled={loading}
                  >
                    {config.preview_reset_btn_text || 'Reset Combo'}
                  </button>
                )}
                {(() => {
                  // COD goes where the merchant put it (COD → Customize →
                  // Combo page), as combo-page.js draws it.
                  const codShown = Boolean(cod) && config.show_cod_button !== false;
                  const placement = codShown ? cod.placement || 'below' : 'below';
                  const codText = cod
                    ? fillPriceTags(
                      cod.look ? (cod.look.text || 'Cash on Delivery') : (cod.text || config.cod_btn_text || 'Cash on Delivery'),
                      // No prepaid offer in the builder: {prepaid_price} = the price.
                      { ...codPriceValues(finalPrice, cod.codFee || 0), prepaid_price: finalPrice },
                      (n) => `${currencySymbol}${Number.isInteger(n) ? n : n.toFixed(2)}`,
                    )
                    : '';
                  // The Checkout text's {price} / {prepaid_price} / {saving}, as combo-page.js fills them.
                  const checkoutLabel = hasPriceTags(config.preview_checkout_btn_text)
                    ? fillPriceTags(
                      config.preview_checkout_btn_text,
                      finalPrice > 0 ? { price: finalPrice, prepaid_price: finalPrice } : {},
                      (n) => `${currencySymbol}${Number.isInteger(n) ? n : n.toFixed(2)}`,
                    )
                    : (config.preview_checkout_btn_text || 'Checkout');
                  const checkoutBtn = config.show_preview_checkout_btn !== false && !(codShown && placement === 'replace') && (
                  <button
                    type="button"
                    onClick={onCheckoutClick}
                    style={{
                      flex: isMobile ? 1 : 'none',
                      width: isMobile ? '100%' : 'auto',
                      background:
                        config.preview_checkout_btn_bg ||
                        config.checkout_btn_bg ||
                        '#000',
                      color:
                        config.preview_checkout_btn_text_color ||
                        config.checkout_btn_text_color ||
                        '#fff',
                      border: 'none',
                      padding: '10px 20px',
                      borderRadius: config.preview_border_radius || 6,
                      fontWeight: 700,
                      cursor: (loading || !canOpenDrawer) ? 'not-allowed' : 'pointer',
                      minHeight: isMobile ? '48px' : 'auto',
                      fontSize: isMobile ? '13px' : 'inherit',
                      opacity: (loading || !canOpenDrawer) ? 0.6 : 1,
                    }}
                    disabled={loading || !canOpenDrawer}
                  >
                    {checkoutLabel}
                  </button>
                  );
                  const codBtn = codShown && (
                  <button
                    type="button"
                    onClick={() => { if (!loading && canOpenDrawer) cod.onCod(); }}
                    style={{
                      flex: isMobile ? 1 : 'none',
                      width: isMobile ? '100%' : 'auto',
                      padding: '10px 20px',
                      cursor: (loading || !canOpenDrawer) ? 'not-allowed' : 'pointer',
                      minHeight: isMobile ? '48px' : 'auto',
                      opacity: (loading || !canOpenDrawer) ? 0.6 : 1,
                      // The combo page button design from COD → Customize, when
                      // the page passes it (cod.look); else the template's colours.
                      ...(cod.look ? {
                        ...codButtonColors(cod.look), ...codButtonType(cod.look), border: 'none', borderRadius: cod.look.radius,
                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                      } : {
                        background: config.cod_btn_bg || '#ffffff',
                        color: config.cod_btn_text_color || '#111827',
                        border: `1.5px solid ${config.cod_btn_text_color || '#111827'}`,
                        borderRadius: config.preview_border_radius || 6,
                        fontWeight: 700,
                        fontSize: isMobile ? '13px' : 'inherit',
                      }),
                    }}
                    disabled={loading || !canOpenDrawer}
                  >
                    {codText}
                  </button>
                  );
                  return placement === 'below' ? <>{checkoutBtn}{codBtn}</> : <>{codBtn}{checkoutBtn}</>;
                })()}
                {config.show_preview_add_to_cart_btn && (
                  <button
                    type="button"
                    onClick={handleAddToCart}
                    style={{
                      flex: isMobile ? 1 : 'none',
                      width: isMobile ? '100%' : 'auto',
                      background: config.preview_add_to_cart_btn_bg || '#fff',
                      color:
                        config.preview_add_to_cart_btn_text_color || '#000',
                      border: 'none',
                      padding: '10px 20px',
                      borderRadius: config.preview_border_radius || 6,
                      fontWeight: 700,
                      cursor: loading ? 'not-allowed' : 'pointer',
                      minHeight: isMobile ? '48px' : 'auto',
                      fontSize: isMobile ? '13px' : 'inherit',
                      opacity: loading || !canOpenDrawer ? 0.6 : 1,
                    }}
                    disabled={loading || !canOpenDrawer}
                  >
                    {config.preview_add_to_cart_btn_text || 'Add to Cart'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {isCartDrawerOpen && (
        <>
          <div
            onClick={() => setIsCartDrawerOpen(false)}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(0, 0, 0, 0.35)',
              zIndex: 9998,
            }}
          />
          <div
            style={{
              position: 'fixed',
              right: 0,
              top: 0,
              height: '100vh',
              width: isMobile ? '100%' : '380px',
              background: '#fff',
              zIndex: 9999,
              boxShadow: '-10px 0 30px rgba(0,0,0,0.2)',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '16px 18px',
                borderBottom: '1px solid #ececec',
                fontWeight: 800,
                fontSize: 18,
              }}
            >
              <span>Cart</span>
              <button
                type="button"
                onClick={() => setIsCartDrawerOpen(false)}
                style={{
                  border: 'none',
                  background: 'transparent',
                  fontSize: 20,
                  cursor: 'pointer',
                  lineHeight: 1,
                }}
              >
                ×
              </button>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '14px 18px' }}>
              {drawerItems.length === 0 ? (
                <div style={{ color: '#666', fontSize: 14 }}>
                  Your cart is empty.
                </div>
              ) : (
                drawerItems.map((item, idx) => (
                  <div
                    key={`${item.variantId || item.id}-${idx}`}
                    style={{
                      display: 'flex',
                      gap: 10,
                      padding: '10px 0',
                      borderBottom: '1px solid #f0f0f0',
                    }}
                  >
                    <img
                      src={item.image}
                      alt={item.title || 'Product'}
                      style={{
                        width: 54,
                        height: 54,
                        objectFit: 'cover',
                        borderRadius: 8,
                        border: '1px solid #eee',
                      }}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontWeight: 700,
                          fontSize: 13,
                          color: '#111',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {item.title || 'Selected product'}
                      </div>
                      <div
                        style={{ fontSize: 12, color: '#666', marginTop: 3 }}
                      >
                        Qty: {Number(item.quantity) || 0}
                      </div>
                      <div
                        style={{ fontSize: 12, color: '#222', marginTop: 3 }}
                      >
                        {currencySymbol}
                        {(
                          (Number(item.price) || 0) *
                          (Number(item.quantity) || 0)
                        ).toFixed(2)}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div
              style={{
                borderTop: '1px solid #ececec',
                padding: '14px 18px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontWeight: 700,
              }}
            >
              <span>Total</span>
              <span>{currencySymbol}{finalPrice.toFixed(2)}</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
