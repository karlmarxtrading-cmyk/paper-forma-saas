@extends('paperforma.layout')
@section('title', __('Premium 370 hari'))
@section('content')
<h1>{{ __('Premium 370 hari') }}</h1>
@if($open && ! in_array($order?->status, ['CREATED','NEEDS_CLARIFICATION','PENDING_REVIEW']))
<p class="lede">{{ __('One bank transfer opens PaperForma Studio for 370 days after approval.') }}</p>
@endif
@include('paperforma.payment-steps')
@endsection
