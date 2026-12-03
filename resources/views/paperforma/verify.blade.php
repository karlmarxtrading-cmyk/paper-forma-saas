@extends('paperforma.layout')
@section('title',__('Verifikasi admin'))
@section('content')<h1>{{ __('Verifikasi admin') }}</h1><form method="post" action="/admin/verify">@csrf<label>{{ __('Kode autentikator') }}<input required name="code" inputmode="numeric" pattern="[0-9]{6}" autocomplete="one-time-code"></label><button>{{ __('Verifikasi') }}</button></form>@endsection
