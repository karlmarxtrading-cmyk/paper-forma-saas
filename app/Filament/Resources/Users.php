<?php

namespace App\Filament\Resources;

use App\Filament\Pages\ListUsers;
use App\Models\User;
use Filament\Resources\Resource;

final class Users extends Resource
{
    protected static ?string $model = User::class;

    protected static ?string $slug = 'users';

    public static function canViewAny(): bool
    {
        return auth()->user()?->can('payment-admin') === true;
    }

    public static function getPages(): array
    {
        return ['index' => ListUsers::route('/')];
    }
}
