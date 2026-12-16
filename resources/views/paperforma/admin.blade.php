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
<div class="table-wrap">
    <table class="staff-table" aria-label="{{ __('Premium requests') }}">
        <thead><tr>@foreach(['Email','Date','Bank transfer','Amount','Status','Actions'] as $heading)<th scope="col">{{ __($heading) }}</th>@endforeach</tr></thead>
        <tbody>
        @forelse($orders as $o)
            @php($issued = json_decode($o->snapshot, true) ?? [])
            <tr>
                <th scope="row">{{ $o->email ?? '—' }}<small class="ref">{{ $o->id }}</small></th>
                <td>{{ $o->created_at }} UTC</td>
                <td>{{ $issued['bank'] ?? '—' }}<small>{{ $issued['recipient'] ?? '—' }}</small></td>
                <td>{{ $issued['label'] ?? '—' }}</td>
                <td><span @class(['status','problem' => $o->status === 'REJECTED','waiting' => $o->status === 'PENDING_REVIEW'])>{{ __('account.status')[$o->status] }}</span></td>
                <td>
                    @if($o->user_id === null)
                        {{ __('staff.retained') }}
                    @elseif($o->status !== 'PENDING_REVIEW')
                        —
                    @elseif((int) $o->user_id === (int) auth()->id())
                        <p>{{ __('staff.own_request') }}</p>
                        <a href="{{ route('pf.order', $o->id) }}">{{ __('Rincian pesanan') }}</a>
                        @can('owner-decisions')
                            <p><a href="{{ route('filament.staff.resources.users.index', ['email' => auth()->user()->email]) }}">{{ __('staff.manual_link') }}</a></p>
                        @else
                            <p>{{ __('staff.ask_owner') }}</p>
                        @endcan
                    @elseif(config('paperforma.review_enabled'))
                        @include('paperforma.review')
                    @else
                        —
                    @endif
                </td>
            </tr>
        @empty
            <tr><td colspan="6">{{ __('Antrean kosong.') }}</td></tr>
        @endforelse
        </tbody>
    </table>
</div>
{{ $orders->links('paperforma.pagination') }}
@include('paperforma.staff-dialog')
</div>
