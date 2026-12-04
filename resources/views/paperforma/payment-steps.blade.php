@php
    $snapshot = $order ? json_decode($order->snapshot, true) : null;
    $locked = $order && in_array($order->status, ['PENDING_REVIEW','CREATED','NEEDS_CLARIFICATION'],true);
    $open = config('paperforma.checkout_enabled') === true && filled(config('paperforma.terms'));
@endphp
<div class="cards steps">
    <section><h2><span>1</span> {{ __('Bank transfer') }}</h2>
        @if($locked)
            <p><strong>{{ $snapshot['bank'] }} · {{ $snapshot['recipient'] }}</strong></p><p class="bank-number">{{ $snapshot['account'] }}</p><p>{{ $snapshot['label'] }} · {{ $snapshot['currency'] }}</p>
        @else
            <fieldset form="record-request"><legend>{{ __('Choose a receiving account') }}</legend>
                @foreach(config('paperforma.methods') as $key => $method)
                    <label class="bank"><input type="radio" form="record-request" name="method" value="{{ $key }}" @checked(old('method',array_key_first(config('paperforma.methods'))) === $key) required>
                    <span><strong>{{ $method['bank'] }} · {{ $method['recipient'] }}</strong><br>{{ $method['account'] }}<br>{{ $method['label'] }} · {{ $method['currency'] }}</span></label>
                @endforeach
            </fieldset>
        @endif
    </section>
    <section><h2><span>2</span> {{ __('Record your request') }}</h2>
        @if(!$locked && $open)
            <p>{{ __('Save your chosen method to receive a reference number.') }}</p>
            <form id="record-request" method="post" action="{{ route('pf.request') }}">@csrf
                <input type="hidden" name="request_key" value="{{ old('request_key', (string) Illuminate\Support\Str::uuid()) }}">
                <button>{{ __('Save Premium request') }}</button>
            </form>
        @elseif(!$locked)<p>{{ __('New requests are currently paused.') }}</p>@endif
        @if($order)
            <p>{{ __('Reference number') }}<br><strong class="ref">{{ $order->id }}</strong></p>
            <p>{{ __('Send your reference and transfer receipt to one contact.') }}</p>
            @php($message = __('PaperForma Premium · :ref · :bank · :name · :amount :currency', ['ref'=>$order->id,'bank'=>$snapshot['bank'],'name'=>$snapshot['recipient'],'amount'=>$snapshot['label'],'currency'=>$snapshot['currency']]))
            <div class="whatsapp">@foreach(config('paperforma.whatsapp') as $name=>$number)<a href="https://wa.me/{{ $number }}?text={{ rawurlencode($message) }}" rel="noreferrer">{{ __('WhatsApp') }} · {{ $name }}</a>@endforeach</div>
        @endif
    </section>
    <section><h2><span>3</span> {{ __('Activation') }}</h2>
        @if($order)<p class="status">{{ __('account.status')[$order->status] }}</p>@endif
        <p>{{ __('Staff check the incoming transfer before activating Premium. You can follow the decision in your account.') }}</p>
        @if($order?->review_note)<p>{{ $order->review_note }}</p>@endif
        <a href="{{ route('pf.account') }}">{{ __('Akun saya') }}</a>
    </section>
</div>
