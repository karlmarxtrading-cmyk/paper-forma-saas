<nav class="staff-nav" aria-label="{{ __('Administration') }}">
    @foreach(['Dashboard'=>'/admin','Users'=>'/admin/users','Premium requests'=>'/admin/payments','Entitlement history'=>'/admin/entitlements','Admin audit'=>'/admin/audit','Owner decisions'=>'/admin/decisions','Back to site'=>'/'] as $label=>$path)
        @if($label !== 'Owner decisions' || auth()->user()->can('owner-decisions'))
            <a href="{{ $path }}" @if(request()->getPathInfo() === $path) aria-current="page" @endif>{{ __($label) }}
            @if($label === 'Premium requests')<span>{{ Illuminate\Support\Facades\DB::table('payment_orders')->where('status','PENDING_REVIEW')->count() }}</span>@endif</a>
        @endif
    @endforeach
</nav>
