@if($paginator->hasPages())
<nav aria-label="{{ __('account.pages') }}">
@if($paginator->previousPageUrl())<a rel="prev" href="{{ $paginator->previousPageUrl() }}">{{ __('Sebelumnya') }}</a>@endif
<span>{{ __('Halaman') }} {{ $paginator->currentPage() }} {{ __('dari') }} {{ $paginator->lastPage() }}</span>
@if($paginator->nextPageUrl())<a rel="next" href="{{ $paginator->nextPageUrl() }}">{{ __('Berikutnya') }}</a>@endif
</nav>
@endif
