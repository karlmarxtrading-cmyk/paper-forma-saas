@extends('paperforma.layout')
@section('title', __('Akun'))
@section('content')
<h1>{{ __('Akun saya') }}</h1>
<p>{{ auth()->user()->email }}</p>
@if (session('account_mail_status') === 'verification-unavailable')
    <p role="status">{{ __('Your account is ready. We could not send the verification email. You may request another verification link.') }}</p>
@endif
@if($active)
<form method="post" action="{{ route('studio.launch') }}">@csrf<button class="cta">{{ __('Buka Studio') }}</button></form>
@else
@php($expired = $access && $access->expires_at <= now('UTC')->toDateTimeString())
<p>{{ $expired ? __('Premium expired') : __('Free') }}</p><a class="cta" href="/upgrade">{{ $expired ? __('Perpanjang') : __('Pilih Premium') }}</a>
@endif
@if (! auth()->user()->hasVerifiedEmail())
    <p>{{ __('account.unverified') }}
        <a href="{{ route('verification.notice') }}">{{ __('account.verify') }}</a>
    </p>
@else
    @if (auth()->user()->can('payment-admin') && ! app(\App\Services\PaymentReviewAuthorization::class)->canEnterAdmin(auth()->user()))
        <p><a href="{{ route('security.edit') }}">{{ __('account.enable_mfa') }}</a></p>
    @endif
    <p>{{ auth()->user()->suspended ? __('Akun dibatasi') : ($active ? __('Premium aktif') : __('Premium tidak aktif')) }}
        @if ($access)
            · {{ __('Period starts') }} {{ \Carbon\Carbon::parse($access->starts_at,'UTC')->timezone('Asia/Jakarta')->format('d/m/Y H:i:s') }} WIB · {{ __('Akhir periode') }} {{ \Carbon\Carbon::parse($access->expires_at, 'UTC')->timezone('Asia/Jakarta')->format('d/m/Y H:i:s') }} WIB
        @endif
    </p>
    @if ($active && ! auth()->user()->suspended && config('paperforma.checkout_enabled') === true && filled(config('paperforma.terms')))
        <a href="/upgrade">{{ $active ? __('Perpanjang') : __('Pilih Premium') }}</a>
    @endif
    <h2>{{ __('Riwayat pembayaran') }}</h2>
    @forelse ($orders as $order)
        <p><a href="{{ route('pf.order', $order->id) }}">{{ $order->id }}</a> · {{ __('account.status')[$order->status] ?? $order->status }}</p>
    @empty
        <p>{{ __('Belum ada pesanan.') }}</p>
    @endforelse
    {{ $orders->links('paperforma.pagination') }}
@endif
@endsection
