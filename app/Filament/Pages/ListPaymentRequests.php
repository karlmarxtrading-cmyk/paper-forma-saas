<?php

namespace App\Filament\Pages;

use App\Filament\Resources\PaymentRequests;
use App\Http\Controllers\PaperFormaController;
use Filament\Resources\Pages\Page;

final class ListPaymentRequests extends Page
{
    protected static string $resource = PaymentRequests::class;

    protected static string $layout = 'paperforma.panel';

    protected string $view = 'paperforma.admin';

    protected function getViewData(): array
    {
        return app(PaperFormaController::class)->admin(request())->getData();
    }
}
