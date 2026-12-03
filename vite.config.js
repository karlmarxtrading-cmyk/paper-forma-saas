import tailwindcss from '@tailwindcss/vite';
import laravel from 'laravel-vite-plugin';
import { local } from 'laravel-vite-plugin/fonts';
import { defineConfig, lazyPlugins } from 'vite-plus';

export default defineConfig({
    plugins: lazyPlugins(() => [
        laravel({
            buildDirectory: 'portal/build',
            hotFile: 'public/portal/hot',
            input: [
                'resources/css/app.css',
                'resources/js/app.js',
            ],
            refresh: true,
            fonts: [
                local('Instrument Sans', {
                    optimizedFallbacks: false,
                    variants: [400, 500, 600].map(weight => ({
                        weight,
                        src: ['woff2', 'woff'].map(format =>
                            `resources/fonts/instrument-sans/instrument-sans-${weight}-normal.${format}`),
                    })),
                }),
            ],
        }),
        tailwindcss(),
    ]),
    server: {
        cors: true,
        watch: {
            ignored: [
                '**/.agents/**',
                '**/.claude/**',
                '**/.cursor/**',
                '**/.junie/**',
                '**/storage/framework/views/**',
                '**/vendor/**',
            ],
        },
    },
});
