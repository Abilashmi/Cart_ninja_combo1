<?php
header('Access-Control-Allow-Origin: *');
header('Content-Type: application/json');

require_once __DIR__ . '/config.php';

// =======================
// INPUTS
// =======================
$shop = $_GET['shop'] ?? '';
$startDate = $_GET['startDate'] ?? null;
$endDate = $_GET['endDate'] ?? null;

if (!$shop) {
    http_response_code(400);
    echo json_encode([
        "success" => false,
        "message" => "shop parameter required"
    ]);
    exit;
}

// =======================
// CONFIG
// =======================
$table = "cart_click_events";
$eventColumn = "event_type";
$domainColumn = "domain";
$dateColumn = "created_at";

// =======================
// CHECK REVENUE COLUMN
// =======================
// config.php only opens $pdo (the old mysqli $conn was removed in May 2026,
// which made this file fail on every request and Home show 0% conversion).
function tableHasColumn(PDO $pdo, string $table, string $column): bool {
    // information_schema, not SHOW COLUMNS: native prepares (config.php sets
    // EMULATE_PREPARES false) reject a placeholder in SHOW statements.
    $stmt = $pdo->prepare(
        "SELECT 1 FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1"
    );
    $stmt->execute([$table, $column]);
    return (bool)$stmt->fetchColumn();
}

try {
    $hasRevenueColumn = tableHasColumn($pdo, $table, "revenue");
} catch (PDOException $e) {
    http_response_code(500);
    echo json_encode(["success" => false, "error" => "Click table unavailable"]);
    exit;
}

$revenueSelect = $hasRevenueColumn
    ? "COALESCE(SUM(`revenue`), 0) as revenue"
    : "0 as revenue";

// =======================
// BUILD QUERY
// =======================
$query = "
    SELECT 
        `$eventColumn` AS event_type,
        COUNT(*) as total,
        $revenueSelect
    FROM `$table`
    WHERE `$domainColumn` = ?
";

$params = [$shop];

// Date filter on the raw column (no DATE()), so the created_at index is used.
if (!empty($startDate)) {
    $query .= " AND `$dateColumn` >= ?";
    $params[] = $startDate . " 00:00:00";
}

if (!empty($endDate)) {
    $query .= " AND `$dateColumn` <= ?";
    $params[] = $endDate . " 23:59:59";
}

$query .= " GROUP BY `$eventColumn`";

// =======================
// PREPARE + EXECUTE
// =======================
try {
    $stmt = $pdo->prepare($query);
    $stmt->execute($params);
    $rows = $stmt->fetchAll(PDO::FETCH_ASSOC);
} catch (PDOException $e) {
    http_response_code(500);
    echo json_encode(["success" => false, "error" => "Query failed"]);
    exit;
}

// =======================
// DEFAULT RESPONSE
// =======================
$analyticsData = [
    'checkout_click' => 0,
    'coupon_click' => 0,
    'upsell_click' => 0,
    'upsell_revenue_generated' => 0,
    'cartdrawer_total_revenue' => 0,
    'cartdrawer_total_coupon_applied' => 0,
];

// =======================
// MAP DATA
// =======================
foreach ($rows as $row) {

    $type = strtolower(trim($row['event_type']));
    $total = (int)$row['total'];
    $revenue = (float)$row['revenue'];

    if (strpos($type, 'checkout') !== false) {
        $analyticsData['checkout_click'] += $total;
    }

    else if (strpos($type, 'coupon') !== false) {
        $analyticsData['coupon_click'] += $total;
        $analyticsData['cartdrawer_total_coupon_applied'] += $total;
    }

    else if (strpos($type, 'upsell') !== false) {
        $analyticsData['upsell_click'] += $total;
        $analyticsData['upsell_revenue_generated'] += $revenue;
    }

    // total revenue from all events
    $analyticsData['cartdrawer_total_revenue'] += $revenue;
}

// =======================
// RESPONSE
// =======================
echo json_encode([
    "success" => true,
    "data" => $analyticsData
]);
?>