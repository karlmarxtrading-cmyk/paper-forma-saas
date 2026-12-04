@extends('paperforma.layout')
@section('title', request()->is('admin/users') ? __('Users') : __('Premium requests'))
@section('content')
{{ $slot }}
@endsection
