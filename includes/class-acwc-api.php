<?php

defined('ABSPATH') || exit;

/**
 * La API pública del coworking en Quorker (sin claves: son datos públicos). Lo único que se escribe
 * es la dirección de Mi cuenta, firmada con la clave del conector.
 */
final class ACWC_Api
{
    /**
     * @return array<mixed>|WP_Error
     */
    public static function get(string $path)
    {
        $base = ACWC_Settings::get()['api_url'];
        if ($base === '') {
            return new WP_Error('acwc_no_url', 'Falta la dirección del coworking en Ajustes → Quorker.');
        }
        $response = wp_remote_get($base.'/api/v1/public/'.ltrim($path, '/'), [
            'timeout' => 15,
            'headers' => ['Accept' => 'application/json'],
        ]);
        if (is_wp_error($response)) {
            return $response;
        }
        $code = wp_remote_retrieve_response_code($response);
        $body = json_decode(wp_remote_retrieve_body($response), true);
        if ($code !== 200 || ! is_array($body)) {
            return new WP_Error('acwc_http', sprintf('Quorker respondió %d.', $code));
        }

        return $body;
    }

    /**
     * Le dice a Quorker dónde está la página Mi cuenta, para que sus mails y los pagos vuelvan a este
     * sitio. null si no hay ninguna.
     *
     * @return array{ok: bool, count: int, error: ?string}
     */
    public static function save_account_page(?string $url): array
    {
        $s = ACWC_Settings::get();
        $body = (string) wp_json_encode(['account_url' => $url, 'sent_at' => time()]);
        $response = wp_remote_post($s['api_url'].'/api/v1/public/site-pages', [
            'timeout' => 15,
            'headers' => [
                'Accept' => 'application/json',
                'Content-Type' => 'application/json',
                'X-Aurel-Signature' => 'sha256='.hash_hmac('sha256', $body, $s['key']),
            ],
            'body' => $body,
        ]);
        if (is_wp_error($response)) {
            return ['ok' => false, 'count' => 0, 'error' => $response->get_error_message()];
        }
        $code = (int) wp_remote_retrieve_response_code($response);
        if ($code === 200) {
            return ['ok' => true, 'count' => $url === null ? 0 : 1, 'error' => null];
        }
        $answer = json_decode(wp_remote_retrieve_body($response), true);

        return ['ok' => false, 'count' => 0, 'error' => (string) ($answer['message'] ?? sprintf('Quorker respondió %d.', $code))];
    }
}
