<nav class="staff-nav" aria-label="{{ __('Administration') }}">
    @foreach(['Dashboard'=>'/admin', 'Users'=>'/admin/users', 'Premium requests'=>'/admin/payments', 'Entitlement history'=>'/admin/entitlements', 'Admin audit'=>'/admin/audit', 'Back to site'=>'/'] as $label=>$path)
        <a href="{{ $path }}" @if(request()->getPathInfo() === $path || ($label === 'Admin audit' && request()->is('admin/decisions'))) aria-current="page" @endif>
            {{ __($label) }}
            @if($label === 'Premium requests')
                <span>{{ Illuminate\Support\Facades\DB::table('payment_orders')->whereNotNull('user_id')->where('status','PENDING_REVIEW')->count() }}</span>
            @endif
        </a>
    @endforeach
</nav>
