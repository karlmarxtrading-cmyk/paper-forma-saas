@extends('paperforma.layout')
@section('title',__($page))
@section('content')
<h1>{{ __($page) }}</h1>
@isset($counts)
<dl class="metric-grid">@foreach($counts as $label=>$number)<div><dt>{{ $label }}</dt><dd>{{ number_format($number) }}</dd></div>@endforeach</dl>
<h2>{{ __('Document tools') }}</h2>
<ul><li><a href="/account">{{ __('Open Studio to import a project ZIP') }}</a></li><li><a href="/#examples">{{ __('Document templates and sample outputs') }}</a></li></ul>
@endisset
@isset($actions)<h2>{{ __('Account decisions') }}</h2>
@foreach($actions as $a)<article>{{ $a->created_at }} UTC · {{ __('staff.'.$a->action) }} · #{{ $a->target_id ?? $a->retained_target }} · {{ $a->reason }}</article>@endforeach {{ $actions->withQueryString()->links('paperforma.pagination') }}@endisset
@isset($compensations)<h2>{{ __('Compensation') }}</h2>@foreach($compensations as $c)<p>#{{ $c->user_id ?? $c->retained_subject }} · {{ $c->starts_at }} — {{ $c->expires_at }} UTC · {{ $c->revoked_at }}</p>@endforeach {{ $compensations->withQueryString()->links('paperforma.pagination') }}@endisset
@isset($events)
@forelse($events as $e)<article><h2>{{ $e->status }}</h2><p>{{ $e->created_at }} UTC · {{ __('Actor') }} #{{ $e->actor_id }}</p><p>{{ $e->order_id }} · {{ $e->previous }} → {{ $e->status }}</p></article>
@empty<p>{{ __('No payment decisions recorded.') }}</p>@endforelse {{ $events->links('paperforma.pagination') }}
@endisset
@isset($grants)
@forelse($grants as $g)<article><h2>{{ __('User') }} #{{ $g->user_id ?? $g->retained_subject }}</h2><p>{{ $g->period_start }} — {{ $g->period_end }} UTC</p><p>{{ $g->order_id }} · {{ $g->revoked_at }}</p></article>
@empty<p>{{ __('No entitlements recorded.') }}</p>@endforelse {{ $grants->links('paperforma.pagination') }}
@endisset
@isset($decisions)
@if(session('decision_status'))<p role="status">{{ session('decision_status') }}</p>@endif
<form action="{{ route('filament.staff.decisions') }}" method="post">@csrf
<label>{{ __('User ID') }}<input type="number" min="1" name="user_id" required></label>
<label>{{ __('Payment review permission') }}<select name="permission"><option value="grant">{{ __('Grant') }}</option><option value="revoke">{{ __('Revoke') }}</option></select></label>
<label>{{ __('Reason') }}<textarea name="reason" required maxlength="500"></textarea></label><label><input type="checkbox" name="confirm" value="1" required> {{ __('I have checked the account and permission.') }}</label>
<button>{{ __('Record decision') }}</button></form>
<h2>{{ __('Decision history') }}</h2>
@forelse($decisions as $d)<article><h3>{{ $d->action }}</h3><p>{{ $d->created_at }} UTC · {{ $d->operator }} @if($d->actor_user_id)#{{ $d->actor_user_id }}@endif</p><p>{{ __('User ID') }} {{ $d->target_user_id ?? '—' }}</p></article>@empty<p>{{ __('No owner decisions recorded.') }}</p>@endforelse
{{ $decisions->links('paperforma.pagination') }}
@endisset
@endsection
