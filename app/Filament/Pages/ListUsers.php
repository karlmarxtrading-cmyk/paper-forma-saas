<?php

namespace App\Filament\Pages;

use App\Filament\Resources\Users;
use App\Http\Controllers\PaperFormaController;
use Filament\Resources\Pages\Page;

final class ListUsers extends Page
{
    protected static string $resource = Users::class;

    protected static string $layout = 'paperforma.panel';

    protected string $view = 'paperforma.users';

    protected function getViewData(): array
    {
        return app(PaperFormaController::class)->users(request())->getData();
    }
}
