<?php

defined('ABSPATH') || exit;

/**
 * Los scripts y los estilos del sitio, y los ajustes que necesitan (window.acwcConfig). Con
 * "Reservar en el sitio" activo van en todas las páginas: cualquier botón o link del menú puede abrir
 * la ventana de reserva, de un plan o de ingreso.
 */
final class ACWC_Assets
{
    /** En orden: cada uno usa los anteriores. */
    private const SCRIPTS = ['core', 'auth', 'booking', 'registration', 'account'];

    public static function boot(): void
    {
        add_action('wp_enqueue_scripts', static function (): void {
            wp_register_style('acwc', ACWC_URL.'assets/acwc.css', [], ACWC_VERSION);
            $previous = [];
            foreach (self::SCRIPTS as $name) {
                wp_register_script('acwc-'.$name, ACWC_URL.'assets/'.$name.'.js', $previous, ACWC_VERSION, ['in_footer' => true, 'strategy' => 'defer']);
                $previous = ['acwc-'.$name];
            }
            wp_add_inline_script('acwc-core', 'window.acwcConfig = '.wp_json_encode(self::config(), JSON_HEX_TAG | JSON_HEX_AMP).';', 'before');
            if (self::enabled()) {
                self::load();
            }
        });
    }

    /** Se puede reservar, contratar e ingresar sin salir del sitio. */
    public static function enabled(): bool
    {
        $s = ACWC_Settings::get();

        return $s['site_booking'] && $s['api_url'] !== '';
    }

    public static function load(): void
    {
        wp_enqueue_style('acwc');
        wp_enqueue_script('acwc-account');
    }

    /** @return array<string, string> */
    private static function config(): array
    {
        $s = ACWC_Settings::get();

        return [
            'api' => $s['api_url'],
            'currency' => (string) get_option('acwc_currency', 'ARS'),
            'booking' => self::enabled() ? ACWC_Settings::page_link('booking_page') : '',
            'account' => ACWC_Settings::page_link('account_page'),
            'policy' => ACWC_Settings::page_link('policy_page'),
            'terms' => ACWC_Settings::page_link('terms_page'),
            'continue' => $s['continue_label'],
            'pay' => $s['pay_label'],
            'empty' => $s['no_slots_text'],
            'note' => $s['price_note'],
            'planLabel' => $s['plan_label'],
        ];
    }
}
