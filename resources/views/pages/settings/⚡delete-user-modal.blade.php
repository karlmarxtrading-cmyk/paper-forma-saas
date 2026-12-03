<?php
use Livewire\Component;
new class extends Component {
    public function deleteUser(): void { abort(403); }
}; ?>
<p><a href="/support">{{ __('Contact support for account closure.') }}</a></p>
