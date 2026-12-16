@php
    $account = $settlements->matchingAccount($issued);
    $canApprove = ! $o->suspended && $account !== null && is_int($issued['amount'] ?? null) && $issued['amount'] > 0;
    $claim = json_decode($o->claim ?? '{}', true) ?? [];
@endphp
<details class="operation">
    <summary>{{ __('Review payment') }}</summary>
    <div>
        <p><strong>{{ $o->email }}</strong><br><small class="ref">{{ $o->id }}</small></p>
        <p>{{ __('Receiving account') }} · {{ $issued['bank'] ?? '—' }} · {{ $issued['account'] ?? '—' }} · {{ $issued['recipient'] ?? '—' }}<br>
            <strong>{{ $issued['label'] ?? '—' }}</strong>
        </p>
        @if($claim)
            <p>{{ __('Claim') }} · {{ $claim['transfer_date'] ?? '—' }} · {{ $claim['sender'] ?? '—' }} · {{ $claim['reference'] ?? '—' }}</p>
        @endif
        @if($canApprove)
            <form method="post" action="/admin/payments/{{ $o->id }}">
                @include('paperforma.staff-context', ['key' => 'approve-'.$o->id])
                <input type="hidden" name="status" value="APPROVED">
                <input type="hidden" name="settlement_account" value="{{ $account }}">
                <input type="hidden" name="credited_currency" value="{{ $issued['currency'] }}">
                <label>{{ __('Statement reference') }}<input required name="statement_ref" maxlength="128" autocomplete="off"></label>
                <small>{{ __('Use the real reference from the bank statement, not the order number.') }}</small>
                <label>{{ __('Amount credited') }} ({{ $issued['currency'] }})<input required name="credited_amount" type="number" min=".01" step=".01" value="{{ sprintf('%d.%02d', intdiv($issued['amount'], 100), $issued['amount'] % 100) }}"></label>
                <label class="bank-attestation"><input type="checkbox" required name="bank_verified" value="1"> {{ __('I verified that funds were received in this account with the matching amount and currency.') }}</label>
                <label>{{ __('Review note (optional)') }}<textarea name="reason" rows="2" maxlength="500"></textarea></label>
                <button type="submit">{{ __('Approve payment') }}</button>
            </form>
        @else
            <p role="alert">{{ $o->suspended ? __('staff.suspended') : __('The receiving account or amount needs reconciliation. Request clarification instead.') }}</p>
        @endif
        <form class="alternative" method="post" action="/admin/payments/{{ $o->id }}">
            @include('paperforma.staff-context', ['key' => 'decision-'.$o->id])
            <label>{{ __('staff.decision_reason') }}<textarea required name="reason" rows="2" maxlength="500"></textarea></label>
            <button class="secondary" name="status" value="NEEDS_CLARIFICATION">{{ __('Clarify') }}</button>
            <button class="danger" name="status" value="REJECTED">{{ __('Reject') }}</button>
        </form>
    </div>
</details>
