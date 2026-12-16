@extends('paperforma.layout')
@section('title', __('Review payment'))
@section('content')
<h1>{{ __('Review payment') }}</h1>
@if(isset($exception) && $exception->getMessage() === __('staff.retained'))
<p role="alert">{{ __('staff.retained') }}</p>
@else
<p role="alert">{{ __('The decision could not be saved. Check the current order status and compare the bank reference, receiving account, amount and currency with the statement. Each transfer can be approved once.') }}</p>
@endif
<a href="{{ route('filament.staff.resources.payments.index') }}">{{ __('Premium requests') }}</a>
@endsection
