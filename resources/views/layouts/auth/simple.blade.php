<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}" class="dark">
    <head>
        @include('partials.head')
    </head>
    <body class="min-h-screen bg-white antialiased dark:bg-linear-to-b dark:from-neutral-950 dark:to-neutral-900">
        <main class="bg-background flex min-h-svh flex-col items-center justify-center gap-6 p-6 md:p-10">
            <div class="flex w-full max-w-sm flex-col gap-2">
                <a href="{{ route(app()->getLocale() === 'en' ? 'home.en' : 'home') }}" class="flex flex-col items-center gap-2 font-medium" wire:navigate>
                    <span class="flex h-9 w-9 mb-1 items-center justify-center rounded-md">
                        <x-app-logo-icon class="size-9 fill-current text-black dark:text-white" />
                    </span>
                    <span class="sr-only">{{ config('app.name', 'Laravel') }}</span>
                </a>
                <nav class="auth-navigation" aria-label="{{ __('homepage.a11y.navigation') }}">
                    <a data-auth-language wire:navigate href="{{ request()->fullUrlWithQuery(['lang' => app()->getLocale() === 'en' ? 'id' : 'en']) }}"
                       hreflang="{{ app()->getLocale() === 'en' ? 'id' : 'en' }}">{{ app()->getLocale() === 'en' ? 'Bahasa Indonesia' : 'English' }}</a>
                    <a href="/account">{{ __('Akun saya') }}</a>
                    @auth
                        <a href="{{ route('pf.account') }}">{{ __('Akun') }}</a>
                    @endauth
                </nav>
                <div class="flex flex-col gap-6">
                    {{ $slot }}
                </div>
            </div>
        </main>

        @persist('toast')
            <flux:toast.group>
                <flux:toast />
            </flux:toast.group>
        @endpersist

        @fluxScripts(['nonce' => \Illuminate\Support\Facades\Vite::cspNonce()])
    </body>
</html>
