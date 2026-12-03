@extends('paperforma.layout')
@section('title', __('Change temporary password'))
@section('content')
<h1>{{ __('Change temporary password') }}</h1>
<form method="post" action="{{ route('staff-password.save') }}">@csrf
<label>{{ __('Temporary password') }}<input name="current_password" type="password" autocomplete="current-password" required></label>
<label>{{ __('New password') }}<input name="password" type="password" minlength="12" autocomplete="new-password" required></label>
<label>{{ __('Confirm password') }}<input name="password_confirmation" type="password" autocomplete="new-password" required></label>
<button>{{ __('Save') }}</button></form>
@endsection
