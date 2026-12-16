<details class="operation">
    <summary>{{ __('staff.'.$op) }}</summary>
    <form method="post" action="/admin/users/{{ $u->id }}/{{ $op }}">
        @include('paperforma.staff-context', ['key' => $op.'-'.$u->id])
        @if($op === 'compensate')
            <p>{{ __('staff.manual_notice', ['email' => $u->email]) }}</p>
            <input type="hidden" name="request_key" value="{{ Illuminate\Support\Str::uuid() }}">
        @else
            <p><strong>{{ $u->email }}</strong> · {{ __('staff.roles.'.$u->role) }}</p>
        @endif
        @if($op === 'role')
            <label>{{ __('Role') }}
                <select name="role">
                    @foreach(['user','admin','owner'] as $role)
                        <option value="{{ $role }}" @selected($u->role === $role)>{{ __('staff.roles.'.$role) }}</option>
                    @endforeach
                </select>
            </label>
            <small>{{ __('staff.role_hint') }}</small>
        @elseif($op === 'delete')
            <p>{{ __('staff.delete_notice') }}</p>
            <p>{{ __('staff.'.$u->account_status) }} · {{ $u->active_id ? __('Premium aktif') : __('Free') }} · {{ __('Sessions') }} {{ $u->session_count }} · {{ __('Orders') }} {{ $u->order_count }}</p>
            <label>{{ __('staff.type_email') }}<input name="email_confirmation" type="email" required autocomplete="off"></label>
        @elseif(in_array($op, ['suspend','unsuspend']))
            <p>{{ __('staff.suspend_notice') }}</p>
        @elseif($op === 'reset' || $op === 'revoke')
            <p>{{ __('staff.'.$op.'_notice') }}</p>
        @endif
        <label>{{ __('Reason') }}<textarea name="reason" maxlength="500" required></textarea></label>
        <label class="bank-attestation"><input type="checkbox" name="confirm" value="1" required>{{ __('staff.confirm') }}</label>
        <button @class(['danger' => in_array($op, ['delete','suspend','revoke'])])>{{ __('staff.'.$op) }}</button>
    </form>
</details>
