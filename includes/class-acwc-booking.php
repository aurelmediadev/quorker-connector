<?php

defined('ABSPATH') || exit;

/**
 * [quorker_reserva]: el calendario para reservar y pagar sin salir del sitio ni tener cuenta.
 *
 * - espacio="identificador": deja elegido ese espacio (en su página no hace falta);
 * - categoria="salas-privadas": limita la lista (una o varias, separadas por coma);
 * - selector="no": oculta la lista de espacios;
 * - pasos="1": solo el calendario; "Continuar" lleva a la página de reserva con lo elegido;
 * - pagina="/reservar/": esa página (si no, la de Ajustes → Quorker).
 *
 * El navegador le pide los horarios y le manda la reserva directo a la API pública de Quorker, como
 * la inscripción a eventos: no usa la clave del conector y Quorker solo acepta este sitio. Así los
 * horarios son siempre los del momento y el límite de intentos cuenta a cada visitante.
 *
 * Si está apagado en los ajustes, sin JavaScript, o si Quorker no ofrece reservar desde el sitio
 * (solo con cuenta, sin Mercado Pago conectado…), queda el botón Reservar de siempre.
 */
final class ACWC_Booking
{
    public static function boot(): void
    {
        add_shortcode('quorker_reserva', [self::class, 'shortcode']);
        add_action('wp_enqueue_scripts', static function (): void {
            wp_register_script('acwc-booking', ACWC_URL.'assets/booking.js', [], ACWC_VERSION, true);
        });
    }

    /**
     * @param  array<string, string>|string  $atts
     */
    public static function shortcode($atts): string
    {
        $atts = shortcode_atts(['espacio' => '', 'categoria' => '', 'selector' => 'si', 'pasos' => 'todos', 'pagina' => ''], is_array($atts) ? $atts : [], 'quorker_reserva');
        $settings = ACWC_Settings::get();
        $slug = sanitize_title($atts['espacio']);
        if ($slug === '' && get_post_type() === ACWC_Spaces::POST_TYPE) {
            $slug = (string) get_post_meta((int) get_the_ID(), 'acw_space_slug', true);
        }
        wp_enqueue_style('acwc');
        $fallback = self::fallback($slug);
        $inquiry = $slug !== '' && ($id = ACWC_Spaces::find($slug)) !== null && get_post_meta($id, 'acw_booking_mode', true) === 'inquiry';
        if (! $settings['site_booking'] || $settings['api_url'] === '' || $inquiry) {
            return $fallback;
        }

        $single = trim($atts['pasos']) === '1';
        $page = self::page_url($atts['pagina']);
        if ($single && $page === '') {
            return $fallback.(current_user_can('manage_options') ? '<p><em>Quorker: elegí la página Reservar en Ajustes → Quorker o usá el atributo pagina.</em></p>' : '');
        }
        wp_enqueue_script('acwc-booking');
        $categories = array_filter(array_map('sanitize_title', explode(',', $atts['categoria'])));
        $data = [
            'api' => $settings['api_url'],
            'space' => $slug,
            'categories' => implode(',', $categories),
            'selector' => in_array(strtolower($atts['selector']), ['no', '0'], true) ? 'no' : 'si',
            'single' => $single ? '1' : '',
            'page' => $page,
            'policy' => (int) $settings['policy_page'] > 0 ? (string) get_permalink((int) $settings['policy_page']) : '',
            'continue' => $settings['continue_label'],
            'pay' => $settings['pay_label'],
            'empty' => $settings['no_slots_text'],
            'note' => $settings['price_note'],
        ];
        $attributes = '';
        foreach ($data as $key => $value) {
            $attributes .= sprintf(' data-%s="%s"', $key, esc_attr((string) $value));
        }

        return '<div class="acwc-booking" data-paso="1"'.$attributes.'><div class="acwc-booking__fallback">'.$fallback.'</div></div>';
    }

    /** La página donde está el calendario completo, o ''. */
    public static function page_url(string $page = ''): string
    {
        $page = trim($page);
        if ($page !== '') {
            return str_starts_with($page, '/') ? home_url($page) : esc_url_raw($page);
        }
        $id = (int) ACWC_Settings::get()['booking_page'];

        return $id > 0 && get_post_status($id) === 'publish' ? (string) get_permalink($id) : '';
    }

    /** El botón de siempre: el del espacio o, si no hay uno elegido, al portal. */
    private static function fallback(string $slug): string
    {
        if ($slug !== '' && ACWC_Spaces::find($slug) !== null) {
            return ACWC_Shortcodes::book_button(['espacio' => $slug]);
        }
        $s = ACWC_Settings::get();
        if ($s['api_url'] === '') {
            return '';
        }

        // Nunca a la página Reservar: es la que se está mostrando.
        return sprintf('<a class="acwc-button" href="%s" target="_blank" rel="noopener">%s</a>', esc_url($s['api_url'].'/mi-cuenta'), esc_html($s['book_label']));
    }
}
