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
@php($issued=json_decode($o->snapshot,true))
<tr><td class="ref">{{ $o->id }}</td><td>{{ $o->created_at }} UTC</td><td>{{ $o->email ?? '—' }}</td><td>{{ $issued['bank'] }} · {{ $issued['recipient'] }}</td><td>{{ $issued['label'] }}</td><td><span class="status">{{ __('account.status')[$o->status] }}</span></td><td>
@if($o->status === 'PENDING_REVIEW' && config('paperforma.review_enabled'))
@foreach(['APPROVED'=>'Approve','REJECTED'=>'Reject','NEEDS_CLARIFICATION'=>'Clarify'] as $status=>$action)
<details><summary>{{ __($action) }}</summary><form method="post" action="/admin/payments/{{ $o->id }}">@csrf
    <p>{{ $o->email }} · {{ $issued['label'] }}<br><small>{{ $o->id }}</small></p>
    @foreach(json_decode($o->claim ?? '{}',true) ?? [] as $field=>$value)<p>{{ __('Claim') }} · {{ $value }}</p>@endforeach
    <input type="hidden" name="status" value="{{ $status }}">
    @if($status==='APPROVED')
        <p>{{ __('Match these details against the receiving bank statement.') }}</p>
        <label>{{ __('Receiving account') }}<select required name="settlement_account"><option value="">—</option>@foreach($settlementAccounts as $key=>$acct)<option value="{{ $key }}">{{ $acct['bank'] }} · {{ $acct['account'] }} · {{ $acct['recipient'] }}</option>@endforeach</select></label>
        <label>{{ __('Statement reference') }}<input required name="statement_ref" maxlength="128"></label>
        <label>{{ __('Amount credited') }}<input required name="credited_amount" type="number" min=".01" step=".01"></label>
        <label>{{ __('Currency') }}<select required name="credited_currency"><option value="">—</option><option>IDR</option><option>NZD</option></select></label>
        <label>{{ __('Date credited') }}<input type="date" required name="credited_date" max="{{ now()->toDateString() }}"></label>
    @endif
    <label>{{ __('Reason') }}<textarea required name="reason" maxlength="500"></textarea></label><button>{{ __('Save decision') }}</button>
</form></details>
@endforeach
@endif
</td></tr>
@empty<tr><td colspan="7">{{ __('Antrean kosong.') }}</td></tr>@endforelse</tbody></table>
</div>
{{ $orders->links('paperforma.pagination') }}
<dialog id="staff-confirmation" aria-labelledby="staff-heading"><h2 id="staff-heading"></h2><div data-form></div><button type="button" data-cancel>{{ __('Cancel') }}</button></dialog>
<script defer src="/portal/staff-dialog.js"></script>
</div>
