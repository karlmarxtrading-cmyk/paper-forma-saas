<?php

namespace App\Providers;

use App\Filament\Resources\PaymentRequests;
use App\Filament\Resources\Users;
use App\Http\Controllers\AdministrationController;
use App\Http\Controllers\PaperFormaController;
use App\Http\Controllers\StaffAccountsController;
use App\Http\Middleware\PaymentAdmin;
use Filament\Panel;
use Filament\PanelProvider;
use Illuminate\Support\Facades\Route;

final class StaffPanelProvider extends PanelProvider
{
    public function panel(Panel $panel): Panel
    {
        return $panel->default()->id('staff')->path('admin')->brandName('PaperForma')->authGuard('web')
            ->middleware(['web'])->authMiddleware(['auth', PaymentAdmin::class], isPersistent: true)
            ->resources([PaymentRequests::class, Users::class])
            ->authenticatedRoutes(function (): void {
                Route::controller(AdministrationController::class)->group(function () {
                    Route::get('/', 'dashboard')->name('dashboard');
                    Route::get('/audit', 'audit')->name('audit');
                    Route::get('/entitlements', 'entitlements')->name('entitlements');
                    Route::middleware('can:owner-decisions')->group(function () {
                        Route::get('/decisions', 'decisions')->name('decisions');
                        Route::post('/decisions', 'changePaymentAdmin')->middleware('throttle:6,1')->name('decisions.save');
                    });
                });
                Route::post('/payments/{id}', [PaperFormaController::class, 'review'])->whereUuid('id')->middleware('throttle:12,1')->name('payments.review');
                Route::post('/users', [StaffAccountsController::class, 'create'])->middleware('throttle:20,1')->name('users.create');
                Route::post('/users/{target}/{operation}', [StaffAccountsController::class, 'apply'])->whereNumber('target')
                    ->whereIn('operation', ['reset', 'role', 'suspend', 'unsuspend', 'delete', 'revoke', 'compensate'])->middleware('throttle:30,1')->name('users.apply');
            });
    }
}
