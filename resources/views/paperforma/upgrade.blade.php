@extends('paperforma.layout')
@section('title',__('Pilih metode pembayaran'))
@section('content')
<h1>{{ __('Premium 370 hari') }}</h1><p>{{ __('Pilih satu rekening untuk pesanan ini.') }}</p>
<form method="post" action="/orders">@csrf<input type="hidden" name="request_key" value="{{ \Illuminate\Support\Str::uuid() }}"><label>{{ __('Metode pembayaran') }}<select name="method">@foreach(config('paperforma.methods') as $id=>$m)<option value="{{ $id }}">{{ $m['label'] }} · {{ $m['bank'] }} · {{ $m['recipient'] }}</option>@endforeach</select></label>
@if(config('paperforma.checkout_enabled') === true && filled(config('paperforma.terms')))<p>{{ config('paperforma.terms') }}</p><button>{{ __('Buat pesanan') }}</button>@else<p>{{ __('Checkout belum dibuka. Tunggu instruksi pesanan sebelum mentransfer dana.') }}</p>@endif</form>
@endsection
