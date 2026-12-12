<div>
<h1>{{ __('Premium requests') }}</h1>
@if(session('payment_reviewed'))<p role="status">{{ session('payment_reviewed') }}</p>@endif
@if(!config('paperforma.review_enabled'))<p role="status">{{ __('Pemeriksaan pembayaran dijeda. Riwayat dan klaim pelanggan tetap tersedia.') }}</p>@endif
<form class="filters" method="get">
    <label>{{ __('Search') }}<input name="q" type="search" value="{{ request('q') }}" placeholder="{{ __('Email or reference') }}"></label>
    <label>Status<select name="status"><option value="all">{{ __('All') }}</option>@foreach(__('account.status') as $key=>$label)<option value="{{ $key }}" @selected(request('status','PENDING_REVIEW')===$key)>{{ $label }}</option>@endforeach</select></label>
    <label>{{ __('Sort') }}<select name="sort"><option value="newest">{{ __('Newest first') }}</option><option value="oldest" @selected(request('sort')==='oldest')>{{ __('Oldest first') }}</option></select></label>
    <button>{{ __('Apply') }}</button>
</form>
<div class="table-wrap" role="region" aria-label="{{ __('Premium requests') }}" tabindex="0">
<table><thead><tr>@foreach(['Reference number','Date','Email','Bank transfer','Amount','Status','Actions'] as $heading)<th scope="col">{{ __($heading) }}</th>@endforeach</tr></thead><tbody>
@forelse($orders as $o)
@php
    $issued = json_decode($o->snapshot, true) ?? [];
@endphp
<tr><td class="ref">{{ $o->id }}</td><td>{{ $o->created_at }} UTC</td><td>{{ $o->email ?? '—' }}</td><td>{{ $issued['bank'] ?? '—' }} · {{ $issued['recipient'] ?? '—' }}</td><td>{{ $issued['label'] ?? '—' }}</td><td><span class="status">{{ __('account.status')[$o->status] }}</span></td><td>
@if($o->status === 'PENDING_REVIEW' && config('paperforma.review_enabled'))
@if((int) $o->user_id === (int) auth()->id())
    <p>{{ __('staff.own_request') }}</p>
    <a href="{{ route('pf.order', $o->id) }}">{{ __('Rincian pesanan') }}</a>
    @can('owner-decisions')
        <p><a href="{{ route('filament.staff.resources.users.index', ['email' => auth()->user()->email]) }}">{{ __('staff.manual_link') }}</a></p>
    @else
        <p>{{ __('staff.ask_owner') }}</p>
    @endcan
@else
@foreach(['APPROVED'=>'Approve','REJECTED'=>'Reject','NEEDS_CLARIFICATION'=>'Clarify'] as $status=>$action)
<details><summary>{{ __($action) }}</summary><form method="post" action="/admin/payments/{{ $o->id }}">@csrf
    <p>{{ $o->email }} · {{ $issued['label'] ?? '—' }}<br><small>{{ $o->id }}</small></p>
    @foreach(json_decode($o->claim ?? '{}',true) ?? [] as $field=>$value)<p>{{ __('Claim') }} · {{ $value }}</p>@endforeach
    <input type="hidden" name="status" value="{{ $status }}">
    @if($status==='APPROVED')
        <p>{{ __('Match these details against the receiving bank statement.') }}</p>
        @php
            $account = $settlements->matchingAccount($issued ?? []);
            $canApprove = $account !== null && is_int($issued['amount'] ?? null) && $issued['amount'] > 0;
        @endphp
        <p><strong>{{ __('Receiving account') }}:</strong> {{ $issued['bank'] ?? '—' }} · {{ $issued['account'] ?? '—' }} · {{ $issued['recipient'] ?? '—' }}</p>
        <p><strong>{{ __('Currency') }}:</strong> {{ $issued['currency'] ?? '—' }}</p>
        @if($canApprove)
            <input type="hidden" name="settlement_account" value="{{ $account }}">
            <input type="hidden" name="credited_currency" value="{{ $issued['currency'] }}">
            <label>{{ __('Statement reference') }}<input required name="statement_ref" maxlength="128" autocomplete="off"></label>
            <p><small>{{ __('Use the real reference from the bank statement, not the order number.') }}</small></p>
            <label>{{ __('Amount credited') }} ({{ $issued['currency'] }})<input required name="credited_amount" type="number" min=".01" step=".01" value="{{ sprintf('%d.%02d', intdiv($issued['amount'], 100), $issued['amount'] % 100) }}"></label>
            <label class="bank-attestation"><input type="checkbox" required name="bank_verified" value="1"> {{ __('I verified that funds were received in this account with the matching amount and currency.') }}</label>
            <label>{{ __('Review note (optional)') }}<textarea name="reason" rows="2" maxlength="500"></textarea></label>
            <button type="submit">{{ __('Approve payment') }}</button>
        @else
            <p role="alert">{{ __('The receiving account or amount needs reconciliation. Request clarification instead.') }}</p>
        @endif
    @else
        <label>{{ __('Reason') }}<textarea required name="reason" rows="2" maxlength="500"></textarea></label>
        <button type="submit">{{ __($action) }}</button>
    @endif
</form></details>
@endforeach
@endif
@endif
</td></tr>
@empty<tr><td colspan="7">{{ __('Antrean kosong.') }}</td></tr>@endforelse</tbody></table>
</div>
{{ $orders->links('paperforma.pagination') }}
<dialog id="staff-confirmation" aria-labelledby="staff-heading"><h2 id="staff-heading"></h2><div data-form></div><button type="button" data-cancel>{{ __('Cancel') }}</button></dialog>
<script defer src="/portal/staff-dialog.js"></script>
</div>
