@extends('errors::minimal')

@section('title', __('Forbidden'))
@section('code', '403')
@section('message')
    @if(request()->is('admin', 'admin/*'))
        <p role="alert">{{ $exception->getMessage() === __('staff.own_request') ? __('staff.own_request') : __('staff.permission_help') }}</p>
        @can('payment-admin')
            <p><a href="{{ route('filament.staff.resources.payments.index') }}">{{ __('Premium requests') }}</a></p>
        @endcan
        <p><a href="{{ route('pf.account') }}">{{ __('Akun saya') }}</a></p>
    @else
        {{ __($exception->getMessage() ?: 'Forbidden') }}
    @endif
@endsection
