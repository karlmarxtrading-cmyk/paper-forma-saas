@extends('paperforma.layout')
@section('title', __('Akun saya'))
@section('content')
<h1>{{ __('Akun saya') }}</h1>
<div class="cards account-cards">
    <section><h2>{{ __('Profil') }}</h2><p><strong>{{ auth()->user()->name }}</strong><br>{{ auth()->user()->email }}</p>
        <a href="{{ route('profile.edit') }}">{{ __('Edit profile') }}</a>
        @unless(auth()->user()->hasVerifiedEmail())
            <p><a href="{{ route('verification.notice') }}">{{ __('account.verify') }}</a></p>
        @endunless
        @if(session('account_mail_status') === 'verification-unavailable')
            <p role="status">{{ __('Your account is ready. We could not send the verification email. You may request another verification link.') }}</p>
        @endif
    </section>
    @php($scheduled = $access && $access->starts_at > now('UTC')->toDateTimeString())
    <section>
        <h2>{{ __('Your plan') }}</h2>
        <p class="plan">{{ $active ? __('Premium aktif') : ($scheduled ? __('account.scheduled') : ($access ? __('Premium expired') : __('Free'))) }}</p>
        @if($access)
            <p>{{ $scheduled ? __('account.scheduled') : __('Akhir periode') }} · {{ \Carbon\CarbonImmutable::parse($scheduled ? $access->starts_at : $access->expires_at, 'UTC')->timezone('Asia/Jakarta')->format('d/m/Y H:i') }} WIB</p>
        @endif
        @if($active)
            <a class="cta" href="{{ route('studio.shell') }}#/workspace">{{ __('Buka Studio') }}</a>
            <p><small>{{ __('account.shared') }}</small></p>
        @endif
        @if($order)
            <p>{{ __('account.status')[$order->status] }}</p>
            <a @class(['cta' => ! $active]) href="{{ route('pf.order', $order->id) }}">{{ $order->status === 'NEEDS_CLARIFICATION' ? __('account.correct') : __('Rincian pesanan') }}</a>
        @elseif($open)
            <a @class(['cta' => ! $active && ! $scheduled]) href="{{ route('pf.premium') }}">{{ $access ? __('Perpanjang') : __('Activate Premium') }}</a>
        @else
            <p>{{ __('New requests are currently paused.') }}</p>
        @endif
        @if(! $active)
            @can('owner-decisions')
                <p><a href="{{ route('filament.staff.resources.users.index', ['email' => auth()->user()->email]) }}">{{ __('staff.manual_link') }}</a></p>
            @endcan
        @endif
    </section>
    <section><h2>{{ __('Premium requests') }}</h2>
        @forelse($orders as $order)<p><a href="{{ route('pf.order',$order->id) }}">{{ $order->id }}</a><br>{{ __('account.status')[$order->status] }}</p>
        @empty<p>{{ __('Belum ada pesanan.') }}</p>@endforelse
        {{ $orders->links('paperforma.pagination') }}
    </section>
    <section><h2>{{ __('Account & help') }}</h2><p><a href="{{ route('security.edit') }}">{{ __('Password and security') }}</a></p><a href="/support">{{ __('Bantuan pembayaran') }}</a>
        @can('payment-admin')<p><a href="/admin">{{ __('Administration') }}</a></p>@endcan
    </section>
</div>
@endsection
