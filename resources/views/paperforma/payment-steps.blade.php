@php
    $snapshot = $order ? json_decode($order->snapshot, true) : null;
    $pending = $order?->status === 'PENDING_REVIEW';
    $claimable = in_array($order?->status, ['CREATED', 'NEEDS_CLARIFICATION'], true);
    $newRequest = ! request()->routeIs('pf.order') && ! $pending && ! $claimable;
@endphp
@if($order)
    <section class="request-state">
        <h2>{{ __('account.status')[$order->status] }}</h2>
        <p class="ref">{{ __('Reference number') }} · {{ $order->id }}</p>
        <p>{{ $snapshot['bank'] }} · {{ $snapshot['recipient'] }} · {{ $snapshot['label'] }}</p>
        @if($order->review_note)<p>{{ $order->review_note }}</p>@endif
        @if($pending || $claimable)
            @if(now('UTC')->toDateTimeString() >= $order->instruction_expires_at)
                <p>{{ __('Instruksi telah kedaluwarsa. Hubungi bantuan sebelum transfer. Dana yang sudah dikirim tetap dapat dilaporkan.') }}</p>
            @else
                <p class="bank-number">{{ $snapshot['account'] }}</p>
            @endif
        @endif
        @if($pending)
            <p>{{ __('Staff check the incoming transfer before activating Premium. You can follow the decision in your account.') }}</p>
            <p>{{ __('Send your reference and transfer receipt to one contact.') }}</p>
            @php($message = __('PaperForma Premium · :ref · :bank · :name · :amount :currency', ['ref'=>$order->id,'bank'=>$snapshot['bank'],'name'=>$snapshot['recipient'],'amount'=>$snapshot['label'],'currency'=>$snapshot['currency']]))
            <div class="whatsapp">@foreach(config('paperforma.whatsapp') as $name=>$number)<a href="https://wa.me/{{ $number }}?text={{ rawurlencode($message) }}" rel="noreferrer">{{ __('WhatsApp') }} · {{ $name }}</a>@endforeach</div>
        @elseif($claimable && ! request()->routeIs('pf.order'))
            <a class="cta" href="{{ route('pf.order', $order->id) }}">{{ $order->status === 'CREATED' ? __('Saya sudah bayar') : __('account.correct') }}</a>
        @elseif($order->status === 'APPROVED' && $active)
            <a class="cta" href="{{ route('studio.shell') }}#/workspace">{{ __('Buka Studio') }}</a>
        @endif
        <p><a href="{{ route('pf.account') }}">{{ __('Akun saya') }}</a></p>
    </section>
@endif
@if($newRequest && $open)
    <div class="cards steps">
        <section><h2><span>1</span> {{ __('Bank transfer') }}</h2>
            <fieldset form="record-request"><legend>{{ __('Choose a receiving account') }}</legend>
                @foreach(config('paperforma.methods') as $key => $method)
                    <label class="bank"><input type="radio" form="record-request" name="method" value="{{ $key }}" @checked(old('method',array_key_first(config('paperforma.methods'))) === $key) required>
                    <span><strong>{{ $method['bank'] }} · {{ $method['recipient'] }}</strong><br>{{ $method['account'] }}<br>{{ $method['label'] }}</span></label>
                @endforeach
            </fieldset>
        </section>
        <section><h2><span>2</span> {{ __('Record your request') }}</h2>
            <p>{{ __('Save your chosen method to receive a reference number.') }}</p>
            <form id="record-request" method="post" action="{{ route('pf.request') }}">@csrf
                <input type="hidden" name="request_key" value="{{ old('request_key', (string) Illuminate\Support\Str::uuid()) }}">
                <button>{{ __('Save Premium request') }}</button>
            </form>
        </section>
        <section><h2><span>3</span> {{ __('Activation') }}</h2>
            <p>{{ __('Staff check the incoming transfer before activating Premium. You can follow the decision in your account.') }}</p>
            <a href="{{ route('pf.account') }}">{{ __('Akun saya') }}</a>
        </section>
    </div>
@elseif($newRequest)
    <section class="request-state">
        <h2>{{ __('New requests are currently paused.') }}</h2>
        <p>{{ __('account.paused') }}</p>
        <a href="{{ route('pf.account') }}">{{ __('Akun saya') }}</a>
    </section>
@endif
