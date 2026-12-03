@extends('paperforma.layout')
@section('title',__('Bantuan'))
@section('content')<h1>{{ __('Bantuan PaperForma') }}</h1><p>{{ __('Untuk pertanyaan pembayaran, sertakan ID pesanan saat menghubungi salah satu kontak di bawah. Simpan password dan naskah Anda di perangkat sendiri.') }}</p><h2>{{ __('Payment terms') }}</h2>
@if(filled(config('paperforma.terms')))<p>{{ config('paperforma.terms') }}</p>@else<p>{{ __('Checkout belum dibuka. Tunggu instruksi pesanan sebelum mentransfer dana.') }}</p>@endif
@if(filled(config('paperforma.fee_policy')))<p>{{ config('paperforma.fee_policy') }}</p>@endif
<h2>{{ __('Your documents') }}</h2><p>{{ __('Drafts and project files are stored on your device. Export a .pfproj backup before switching browser profiles.') }}</p>
@endsection
