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
    <section><h2>{{ __('Your plan') }}</h2><p class="plan">{{ $active ? __('Premium aktif') : ($access ? __('Premium expired') : __('Free')) }}</p>
        @if($access)<p>{{ __('Akhir periode') }} · {{ \Carbon\CarbonImmutable::parse($access->expires_at, 'UTC')->timezone('Asia/Jakarta')->format('d/m/Y H:i') }} WIB</p>@endif
        @if($active)<a class="cta" href="{{ route('studio.shell') }}#/workspace">{{ __('Buka Studio') }}</a>@endif
        <a class="{{ $active ? '' : 'cta' }}" href="{{ route('pf.premium') }}">{{ $active ? __('Perpanjang') : __('Activate Premium') }}</a>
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
