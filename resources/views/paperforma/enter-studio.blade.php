@extends('paperforma.layout')
@section('title', __('Buka Studio'))
@section('content')
<form method="post" id="studio-entry" action="{{ route('studio.enter') }}">@csrf
<input type="hidden" name="ticket" value="{{ $ticket }}"><button>{{ __('Buka Studio') }}</button></form>
<script defer src="/portal/enter-studio.js"></script>
@endsection
