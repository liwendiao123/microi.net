<?php
declare(strict_types=1);

function respond(int $status, string $json): never
{
    http_response_code($status);
    header('Content-Type: application/json');
    echo $json;
    exit;
}

function encodeLength(int $length): string
{
    $bytes = '';
    while ($length >= 128) {
        $bytes .= chr(($length & 127) | 128);
        $length >>= 7;
    }
    return $bytes . chr($length);
}

function decodeVarint(string $bytes, int &$position): int
{
    $value = 0;
    for ($shift = 0; $shift <= 28 && $position < strlen($bytes); $shift += 7) {
        $byte = ord($bytes[$position++]);
        $value |= ($byte & 127) << $shift;
        if (($byte & 128) === 0) return $value;
    }
    throw new RuntimeException('Invalid protobuf varint');
}

function encodeStringField(int $field, string $value): string
{
    return chr(($field << 3) | 2) . encodeLength(strlen($value)) . $value;
}

function encodeRoute(string $json): string
{
    $data = json_decode($json, false, 64, JSON_THROW_ON_ERROR);
    if (!is_object($data) || !is_string($data->route ?? null)
        || !is_string($data->json ?? '') || !is_string($data->method ?? '')
        || (isset($data->query) && !is_object($data->query))) {
        throw new RuntimeException('Invalid route request');
    }
    $message = encodeStringField(1, $data->route) . encodeStringField(2, $data->json ?? '')
        . encodeStringField(3, $data->method ?? '');
    foreach ($data->query ?? new stdClass() as $key => $value) {
        if (!is_string($value)) throw new RuntimeException('Invalid query value');
        $message .= encodeStringField(4, encodeStringField(1, $key) . encodeStringField(2, $value));
    }
    return $message;
}

function decodeReply(string $frame): array
{
    if (strlen($frame) < 7 || $frame[0] !== "\0"
        || unpack('N', substr($frame, 1, 4))[1] !== strlen($frame) - 5) {
        throw new RuntimeException('Invalid gRPC response frame');
    }
    $position = 5;
    $reply = null;
    $status = 200;
    while ($position < strlen($frame)) {
        $tag = decodeVarint($frame, $position);
        if ($tag === 10 && $reply === null) {
            $length = decodeVarint($frame, $position);
            if ($length > strlen($frame) - $position) throw new RuntimeException('Invalid protobuf field length');
            $reply = substr($frame, $position, $length);
            $position += $length;
        } elseif ($tag === 16) {
            $status = decodeVarint($frame, $position);
        } else {
            throw new RuntimeException('Unexpected protobuf response field');
        }
    }
    if ($reply === null) throw new RuntimeException('Missing JSON response');
    return [$status, $reply];
}

$route = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if ($_SERVER['REQUEST_METHOD'] === 'GET' && $route === '/readyz') {
    respond(200, '{"status":"ready"}');
}
$routes = [
    'form' => ['FormEngine', ['GetFormData', 'GetTableData', 'GetTableDataCount', 'AddFormData', 'UptFormData', 'DelFormData']],
    'engine' => ['ApiEngine', ['Invoke', 'Login', 'RefreshToken', 'Logout']],
    'controller' => ['Controller', ['Invoke']]
];
$segments = explode('/', $route);
$group = $routes[$segments[1] ?? ''] ?? null;
$operation = $segments[2] ?? '';
if ($_SERVER['REQUEST_METHOD'] !== 'POST' || count($segments) !== 3 || $group === null || !in_array($operation, $group[1], true)) {
    respond(404, '{}');
}
$json = file_get_contents('php://input', false, null, 0, 1024 * 1024 + 1);
if ($json === false || strlen($json) > 1024 * 1024) respond(413, '{}');

$endpoint = rtrim(getenv('MICROI_GRPC_URL') ?: 'http://127.0.0.1:5082', '/');
try {
    $message = $operation === 'Invoke' ? encodeRoute($json) : encodeStringField(1, $json);
} catch (JsonException | RuntimeException) {
    respond(400, '{"error":"Invalid route request"}');
}
$body = "\0" . pack('N', strlen($message)) . $message;
$headers = ['content-type: application/grpc', 'te: trailers', 'grpc-timeout: 10S'];
foreach (['authorization', 'osclient', 'did', 'lang'] as $header) {
    $value = $_SERVER['HTTP_' . strtoupper($header)] ?? null;
    if ($value !== null && !preg_match('/[\r\n]/', $value)) $headers[] = $header . ': ' . $value;
}
$responseHeaders = [];
$frame = '';
$curl = curl_init($endpoint . '/microi.formengine.v1.' . $group[0] . '/' . $operation);
curl_setopt_array($curl, [
    CURLOPT_HTTP_VERSION => CURL_HTTP_VERSION_2_PRIOR_KNOWLEDGE,
    CURLOPT_PROTOCOLS_STR => 'http,https',
    CURLOPT_POST => true,
    CURLOPT_POSTFIELDS => $body,
    CURLOPT_HTTPHEADER => $headers,
    CURLOPT_TIMEOUT => 10,
    CURLOPT_HEADERFUNCTION => static function ($handle, string $line) use (&$responseHeaders): int {
        $separator = strpos($line, ':');
        if ($separator !== false) {
            $responseHeaders[strtolower(substr($line, 0, $separator))] = trim(substr($line, $separator + 1));
        }
        return strlen($line);
    },
    CURLOPT_WRITEFUNCTION => static function ($handle, string $bytes) use (&$frame): int {
        if (strlen($frame) + strlen($bytes) > 4 * 1024 * 1024 + 10) return 0;
        $frame .= $bytes;
        return strlen($bytes);
    }
]);
if ($ca = getenv('MICROI_GRPC_CA_FILE')) curl_setopt($curl, CURLOPT_CAINFO, $ca);
if (!curl_exec($curl) || curl_getinfo($curl, CURLINFO_HTTP_CODE) !== 200) {
    error_log('gRPC connection failed: ' . curl_error($curl));
    respond(502, json_encode(['grpcStatus' => 14, 'transportError' => curl_errno($curl)]));
}
$grpcStatus = $responseHeaders['grpc-status'] ?? null;
if ($grpcStatus !== '0') respond(502, json_encode(['grpcStatus' => $grpcStatus === null ? 13 : (int)$grpcStatus]));

try {
    [$status, $reply] = decodeReply($frame);
    if (isset($responseHeaders['authorization'])) header('authorization: ' . $responseHeaders['authorization']);
    respond($status === 204 ? 204 : 200, $status === 204 ? '' : $reply);
} catch (RuntimeException) {
    respond(502, '{"grpcStatus":13}');
}
