<div>
    @php $owner = auth()->user()->is_owner; @endphp
    <div class="staff-title">
        <h1>{{ __('Users') }}</h1>
        <details class="operation">
            <summary class="cta">{{ __('Create account') }}</summary>
            <form method="post" action="/admin/users">
                @include('paperforma.staff-context', ['key' => 'create'])
                <label>{{ __('Name') }}<input name="name" required maxlength="150" value="{{ old('name') }}"></label>
                <label>Email<input type="email" name="email" required maxlength="254" autocomplete="off" value="{{ old('email') }}"></label>
                @if($owner)
                    <label>{{ __('Role') }}<select name="role">
                        @foreach(['user','admin','owner'] as $role)
                            <option value="{{ $role }}">{{ __('staff.roles.'.$role) }}</option>
                        @endforeach
                    </select></label>
                @endif
                <label>{{ __('Reason') }}<textarea name="reason" required maxlength="500"></textarea></label>
                <button>{{ __('Create account') }}</button>
            </form>
        </details>
    </div>
    @if(session('staff_status'))
        <p role="status">{{ session('staff_status') }}
            @if(session('staff_status') === __('staff.manual_saved'))<a href="/account">{{ __('Akun saya') }}</a>@endif
        </p>
    @endif
    <form method="get" class="filters">
        <label>{{ __('Name or email') }}<input name="email" type="search" maxlength="254" value="{{ request('email') }}"></label>
        <label>{{ __('Role') }}<select name="role"><option value="">{{ __('All') }}</option>
            @foreach(['user','admin','owner'] as $role)<option value="{{ $role }}" @selected(request('role') === $role)>{{ __('staff.roles.'.$role) }}</option>@endforeach
        </select></label>
        <label>{{ __('Status') }}<select name="status"><option value="">{{ __('All') }}</option>
            @foreach(['active','suspended'] as $status)<option value="{{ $status }}" @selected(request('status') === $status)>{{ __('staff.'.$status) }}</option>@endforeach
        </select></label>
        <label>{{ __('staff.plan') }}<select name="tier"><option value="">{{ __('All') }}</option>
            @foreach(['premium','free'] as $tier)<option value="{{ $tier }}" @selected(request('tier') === $tier)>{{ ucfirst($tier) }}</option>@endforeach
        </select></label>
        <label>{{ __('Sort') }}<select name="sort">
            @foreach(['newest'=>'Newest first','oldest'=>'Oldest first','name'=>'Name'] as $key=>$label)<option value="{{ $key }}" @selected(request('sort','newest') === $key)>{{ __($label) }}</option>@endforeach
        </select></label>
        <button>{{ __('Cari') }}</button>
    </form>
    <div class="table-wrap">
        <table class="staff-table" aria-label="{{ __('Users') }}">
            <thead><tr>@foreach(['Users','Role','Status','Premium','Actions'] as $label)<th scope="col">{{ __($label) }}</th>@endforeach</tr></thead>
            <tbody>
            @forelse($users as $u)
                @php
                    $self = (int) $u->id === (int) auth()->id();
                    $scheduled = $u->starts_at && $u->starts_at > now('UTC')->toDateTimeString();
                    $expired = $u->expires_at && $u->expires_at <= now('UTC')->toDateTimeString();
                @endphp
                <tr>
                    <th scope="row">{{ $u->name }}<small>{{ $u->email }}</small></th>
                    <td>{{ __('staff.roles.'.$u->role) }}</td>
                    <td><span @class(['status','problem' => $u->suspended])>{{ __('staff.'.$u->account_status) }}</span>
                        @if($u->must_change_password)<small>{{ __('staff.change_required') }}</small>@endif
                    </td>
                    <td>
                        <span @class(['status','muted' => ! $u->active_id])>{{ $u->active_id ? __('Premium aktif') : __('Free') }}</span>
                        @if($u->active_id || $expired || $scheduled)
                            <small>{{ $scheduled ? __('account.scheduled') : ($expired ? __('Premium expired') : __('Akhir Premium')) }}<br>{{ $scheduled ? $u->starts_at : $u->expires_at }} UTC</small>
                        @endif
                    </td>
                    <td>
                        @if($u->pending_id && ! $self && config('paperforma.review_enabled'))
                            <a class="review-link" href="{{ route('filament.staff.resources.payments.index', ['q' => $u->pending_id]) }}">{{ __('Review payment') }}</a>
                        @endif
                        @if($self && $owner)
                            @include('paperforma.account-action', ['op' => 'compensate'])
                        @elseif(! $self && ($owner || $u->role === 'user'))
                            <details class="row-actions" name="customer-actions">
                                <summary>{{ __('Actions') }}</summary>
                                @foreach(array_filter([$owner && ! $u->suspended ? 'compensate' : null, 'reset', $u->suspended ? 'unsuspend' : 'suspend', $owner ? 'role' : null, $owner && $u->expires_at && ! $expired ? 'revoke' : null, 'delete']) as $op)
                                    @include('paperforma.account-action')
                                @endforeach
                            </details>
                        @elseif(! $u->pending_id || $self || ! config('paperforma.review_enabled'))
                            —
                        @endif
                    </td>
                </tr>
            @empty
                <tr><td colspan="5">{{ __('staff.no_users') }} <a href="/admin/users">{{ __('All') }}</a></td></tr>
            @endforelse
            </tbody>
        </table>
    </div>
    {{ $users->links('paperforma.pagination') }}
    @include('paperforma.staff-dialog')
</div>
