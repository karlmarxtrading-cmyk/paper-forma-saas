@extends('paperforma.layout')
@section('title',__('Rincian pesanan'))
@section('content')
@php($s=json_decode($order->snapshot,true))
<h1>{{ __('Rincian pesanan') }}</h1><code>{{ $order->id }}</code><article><h2>{{ $s['label'] }}</h2><p>{{ $s['bank'] }} · {{ $s['account'] }} · {{ $s['recipient'] }}</p><p>{{ $s['days'] }} {{ __('hari') }} · {{ $s['terms'] }}</p>@if(!empty($s['fee_policy']))<p>{{ $s['fee_policy'] }}</p>@endif</article>
<p>Status {{ __('account.status')[$order->status] ?? $order->status }}. {{ $order->review_note }}</p>
@if(in_array($order->status,['CREATED','NEEDS_CLARIFICATION']))
@if(now('UTC')->toDateTimeString() >= $order->instruction_expires_at)<p>{{ __('Instruksi telah kedaluwarsa. Hubungi bantuan sebelum transfer. Dana yang sudah dikirim tetap dapat dilaporkan.') }}</p>@endif
<form method="post" action="/orders/{{ $order->id }}/claim">@csrf<label>{{ __('Tanggal transfer') }}<input type="date" required name="transfer_date"></label><label>{{ __('Nama pengirim') }}<input required name="sender" maxlength="100"></label><label>{{ __('Referensi (opsional)') }}<input name="reference" maxlength="128"></label><button>{{ __('Saya sudah bayar') }}</button></form>
@elseif($order->status==='APPROVED')
<a href="/account">{{ __('Akun saya') }}</a>
@else<p>{{ __('Periksa kembali halaman ini untuk melihat hasil pemeriksaan.') }}</p>@endif
@endsection
