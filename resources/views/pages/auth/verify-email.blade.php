<x-layouts::auth :title="__('Verify your email')">
    <div class="flex flex-col gap-6">
        <x-auth-header :title="__('Verify your email')" :description="__('Your basic dashboard is available. For account actions that require a verified address, request a verification link and open it from your inbox.')" />

        @if (session('status') === 'verification-link-sent')
            <p role="status">{{ __('The verification link was submitted to the mail service. Check your inbox and spam folder.') }}</p>
        @elseif (session('status') === 'verification-unavailable' || session('account_mail_status') === 'verification-unavailable')
            <p role="alert">{{ __('The email service could not send the link. Please try again later.') }}</p>
        @endif

        <form method="POST" action="{{ route('verification.send') }}">
            @csrf
            <flux:button type="submit" variant="primary" class="w-full">{{ __('Send verification link') }}</flux:button>
        </form>
        <flux:link :href="route('dashboard')">{{ __('Back to my account') }}</flux:link>
        <flux:link href="/account">{{ __('Akun saya') }}</flux:link>
        <form method="POST" action="{{ route('logout') }}">
            @csrf
            <flux:button type="submit" variant="ghost" data-test="logout-button">{{ __('Log out') }}</flux:button>
        </form>
    </div>
</x-layouts::auth>
