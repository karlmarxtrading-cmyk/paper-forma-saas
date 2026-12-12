<div>
<h1>{{ __('Pelanggan') }}</h1>
@if(session('staff_status'))<p role="status">{{ session('staff_status') }}</p>@endif
<form method="get" class="filters">
<label>{{ __('Name or email') }}<input name="email" type="search" value="{{ request('email') }}"></label>
<label>{{ __('Role') }}<select name="role"><option value="">—</option>@foreach(['user','admin','owner'] as $role)<option @selected(request('role')===$role)>{{ $role }}</option>@endforeach</select></label>
<label>{{ __('Status') }}<select name="status"><option value="">—</option>@foreach(['active','suspended'] as $status)<option @selected(request('status')===$status)>{{ $status }}</option>@endforeach</select></label>
<label>Premium<select name="tier"><option value="">—</option>@foreach(['premium','free'] as $tier)<option @selected(request('tier')===$tier)>{{ $tier }}</option>@endforeach</select></label><label>{{ __('Sort') }}<select name="sort">@foreach(['newest'=>'Newest first','oldest'=>'Oldest first','name'=>'Name'] as $key=>$label)<option value="{{ $key }}" @selected(request('sort','newest')===$key)>{{ __($label) }}</option>@endforeach</select></label><button>{{ __('Cari') }}</button></form>
<details><summary>{{ __('Create account') }}</summary><form method="post" action="/admin/users">@csrf
<label>{{ __('Name') }}<input name="name" required maxlength="150"></label>
<label>Email<input type="email" name="email" required autocomplete="off"></label>
<label>{{ __('Role') }}<select name="role">@foreach(auth()->user()->is_owner ? ['user','admin','owner'] : ['user'] as $role)<option>{{ $role }}</option>@endforeach</select></label>
<label>{{ __('Reason') }}<textarea name="reason" required maxlength="500"></textarea></label><button>{{ __('Create account') }}</button>
</form></details>
@foreach($users as $u)
<article class="user-row"><h2>{{ $u->name }}</h2><p>{{ $u->email }}</p><p>#{{ $u->id }} · {{ $u->role }} · {{ $u->account_status }} · {{ $u->expires_at ? __('Akhir Premium').' '.$u->expires_at.' UTC' : __('Belum Premium') }}</p>
@php($self = (int) $u->id === (int) auth()->id())
@if(auth()->user()->is_owner || (! $self && $u->role === 'user'))
@foreach($self ? ['compensate'] : array_filter(['reset', $u->suspended ? 'unsuspend' : 'suspend', auth()->user()->is_owner ? 'role' : null, auth()->user()->is_owner ? 'compensate' : null, auth()->user()->is_owner ? 'revoke' : null, 'delete']) as $op)
<details><summary>{{ __('staff.'.$op) }}</summary><form method="post" action="/admin/users/{{ $u->id }}/{{ $op }}">@csrf
@if($op==='role')<label>{{ __('Role') }}<select name="role">@foreach(['user','admin','owner'] as $r)<option @selected($u->role===$r)>{{ $r }}</option>@endforeach</select></label>@endif
@if($op==='delete')<p>{{ __('staff.delete_notice') }} {{ __('Sessions') }}: {{ $u->session_count }} · {{ __('Orders') }}: {{ $u->order_count }}</p><label>{{ __('staff.type_email') }}<input name="email_confirmation" type="email" required autocomplete="off"></label>@endif
@if($op==='suspend' || $op==='unsuspend')<p>{{ __('staff.suspend_notice') }}</p>@endif
@if($op==='compensate')
    <p>{{ __('staff.manual_notice', ['email' => $u->email]) }}</p>
    <input type="hidden" name="request_key" value="{{ Illuminate\Support\Str::uuid() }}">
@endif
<label>{{ __('Reason') }}<textarea name="reason" maxlength="500" required></textarea></label>
<label><input type="checkbox" name="confirm" value="1" required>{{ __('staff.confirm') }}</label><button>{{ __('staff.'.$op) }}</button></form></details>
@endforeach
@endif</article>
@endforeach
{{ $users->withQueryString()->links('paperforma.pagination') }}
<dialog id="staff-confirmation" aria-labelledby="staff-action-heading"><h2 id="staff-action-heading"></h2><div data-form></div><button type="button" data-cancel>{{ __('Cancel') }}</button></dialog>
<script defer src="/portal/staff-dialog.js"></script>
</div>
