@extends('paperforma.layout')
@section('title', __('Temporary password'))
@section('content')
<h1>{{ __('Temporary password') }}</h1>
<p>{{ __('Copy this password now and share it privately with the account holder. It is shown once.') }}</p>
<output id="temporary-password">{{ $secret }}</output><p><a href="{{ route('filament.staff.resources.users.index', $filters) }}">{{ __('Users') }}</a></p>
@endsection
