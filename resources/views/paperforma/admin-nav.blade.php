<nav class="management-nav" aria-label="{{ __('Administration') }}">
@foreach(['Dashboard'=>'/admin','Users'=>'/admin/users','Admin audit'=>'/admin/audit','Owner decisions'=>'/admin/decisions','Premium requests'=>'/admin/payments','Entitlement history'=>'/admin/entitlements','Back to site'=>'/'] as $label=>$url)
@if($label !== 'Owner decisions' || auth()->user()->can('owner-decisions'))
<a href="{{ $url }}" @if(request()->getPathInfo()===$url) aria-current="page" @endif>{{ __($label) }}</a>
@endif
@endforeach
</nav>
