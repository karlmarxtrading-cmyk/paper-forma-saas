@extends('paperforma.layout')
@section('title',__('Rincian pesanan'))
@section('content')
<h1>{{ __('Premium request') }}</h1>
@include('paperforma.payment-steps')
@if(in_array($order->status, ['CREATED', 'NEEDS_CLARIFICATION'], true))
    @php($claim = json_decode($order->claim ?? '{}', true))
    <form method="post" action="/orders/{{ $order->id }}/claim">
        @csrf
        <label>{{ __('Tanggal transfer') }}<input type="date" required name="transfer_date" value="{{ old('transfer_date', $claim['transfer_date'] ?? '') }}"></label>
        <label>{{ __('Nama pengirim') }}<input required name="sender" maxlength="100" value="{{ old('sender', $claim['sender'] ?? '') }}"></label>
        <label>{{ __('Referensi (opsional)') }}<input name="reference" maxlength="128" value="{{ old('reference', $claim['reference'] ?? '') }}"></label>
        <button>{{ $order->status === 'CREATED' ? __('Saya sudah bayar') : __('account.correct') }}</button>
    </form>
@endif
@endsection
