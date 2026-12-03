@extends('paperforma.layout')
@section('title',__('Pemeriksaan pembayaran'))
@section('content')
<h1>{{ __('Periksa pembayaran') }}</h1>
@if(session('payment_reviewed'))<p role="status">{{ session('payment_reviewed') }}</p>@endif
@if(config('paperforma.review_enabled') !== true)<aside role="status">{{ __('Pemeriksaan pembayaran dijeda. Riwayat dan klaim pelanggan tetap tersedia.') }}</aside>@endif
@forelse($orders as $o)
@php($s=json_decode($o->snapshot,true))
<article><h2>{{ $s['label'] }}</h2><p>{{ $o->id }} · {{ $s['bank'] }} {{ $s['account'] }} · {{ $s['recipient'] }}</p>
@foreach(json_decode($o->claim,true) as $field=>$value)<p>{{ $field }} · {{ $value }}</p>@endforeach
<form method="post" action="/admin/payments/{{ $o->id }}">@csrf<label>{{ __('Keputusan') }}<select name="status"><option>NEEDS_CLARIFICATION</option><option>REJECTED</option><option>APPROVED</option></select></label><label>{{ __('Rekening yang benar-benar menerima dana (wajib untuk approval)') }}<select name="settlement_account"><option value="">{{ __('Pilih berdasarkan mutasi rekening') }}</option>@foreach($settlementAccounts as $key=>$account)<option value="{{ $key }}">{{ $account['bank'] }} · {{ $account['account'] }} · {{ $account['recipient'] }} · {{ $account['currency'] }}</option>@endforeach</select></label><label>{{ __('Referensi mutasi rekening penerima (wajib untuk approval)') }}<input name="statement_ref" maxlength="128"></label><p>{{ __('Salin referensi persis dari mutasi yang telah dicocokkan. Spasi tepi diabaikan; huruf besar dan kecil tetap dibedakan. Pastikan rekening, nominal, mata uang, pengirim, dan tanggal cocok. Ketidaksesuaian memerlukan klarifikasi.') }}</p><label>{{ __('Alasan untuk pelanggan') }}<textarea required name="reason" maxlength="500"></textarea></label><button @disabled(config('paperforma.review_enabled') !== true)>{{ __('Simpan hasil pemeriksaan') }}</button></form></article>@empty<p>{{ __('Antrean kosong.') }}</p>@endforelse {{ $orders->links('paperforma.pagination') }}
<a href="/admin/users">{{ __('Cari pelanggan') }}</a><h2>{{ __('50 tindakan terbaru') }}</h2>@foreach($events as $e)<p>{{ $e->created_at }} UTC · {{ __('Admin/pengguna') }} {{ $e->actor_id }} · {{ $e->order_id }} · {{ $e->previous }} → {{ $e->status }} · {{ $e->reason }}</p>@endforeach
@endsection
