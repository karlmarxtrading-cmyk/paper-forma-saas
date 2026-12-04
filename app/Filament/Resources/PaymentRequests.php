<?php

namespace App\Filament\Resources;

use App\Filament\Pages\ListPaymentRequests;
use App\Models\PaymentOrder;
use Filament\Resources\Resource;

final class PaymentRequests extends Resource
{
    protected static ?string $model = PaymentOrder::class;

    protected static ?string $slug = 'payments';

    public static function canViewAny(): bool
    {
        return auth()->user()?->can('payment-admin') === true;
    }

    public static function getPages(): array
    {
        return ['index' => ListPaymentRequests::route('/')];
    }
}
