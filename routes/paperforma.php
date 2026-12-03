<?php

use App\Http\Controllers\AdministrationController;
use App\Http\Controllers\HomepageController;
use App\Http\Controllers\PaperFormaController as Portal;
use App\Http\Controllers\PremiumStudioController;
use App\Http\Controllers\StaffAccountsController;
use App\Http\Middleware\PaymentAdmin;
use App\Http\Middleware\RecentAdminFactor;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Route;

Route::withoutMiddleware('web')->group(function () {
    Route::get('/', HomepageController::class)->name('home');
    Route::get('/en', HomepageController::class)->name('home.en');
    Route::get('/sw.js', fn () => response(File::get(resource_path('js/retire-root-worker.js')), 200, ['Content-Type' => 'text/javascript; charset=utf-8', 'Cache-Control' => 'private, no-store']));
    Route::get('/studio/sw.js', fn () => response(File::get(resource_path('js/retire-root-worker.js')), 200, ['Content-Type' => 'text/javascript; charset=utf-8', 'Cache-Control' => 'private, no-store']));
});
Route::redirect('/favicon.ico', '/portal/favicon.ico');
Route::view('/support', 'paperforma.support');
Route::get('/account', [Portal::class, 'account'])->middleware('auth')->name('pf.account');
Route::middleware(['auth', 'verified'])->group(function () {
    Route::view('/upgrade', 'paperforma.upgrade');
    Route::post('/orders', [Portal::class, 'create'])->middleware('throttle:12,1');
    Route::get('/orders/{id}', [Portal::class, 'show'])->whereUuid('id')->name('pf.order');
    Route::post('/orders/{id}/claim', [Portal::class, 'claim'])->whereUuid('id')->middleware('throttle:12,1');
    Route::middleware([PaymentAdmin::class, 'password.confirm'])->group(function () {
        Route::view('/admin/verify', 'paperforma.verify')->name('pf.verify');
        Route::post('/admin/verify', [Portal::class, 'verifyAdmin'])->middleware('throttle:5,1');
        Route::middleware(RecentAdminFactor::class)->controller(AdministrationController::class)->group(function () {
            Route::get('/admin', 'dashboard')->name('pf.dashboard');
            Route::get('/admin/audit', 'audit')->name('pf.audit');
            Route::get('/admin/entitlements', 'entitlements')->name('pf.entitlements');
            Route::middleware('can:owner-decisions')->group(function () {
                Route::get('/admin/decisions', 'decisions')->name('pf.decisions');
                Route::post('/admin/decisions', 'changePaymentAdmin')->middleware('throttle:6,1');
            });
        });
        Route::get('/admin/users', [Portal::class, 'users'])->middleware(RecentAdminFactor::class);
        Route::get('/admin/payments', [Portal::class, 'admin'])->middleware(RecentAdminFactor::class)->name('pf.admin');
        Route::post('/admin/payments/{id}', [Portal::class, 'review'])->whereUuid('id')->middleware([RecentAdminFactor::class, 'throttle:12,1']);
    });
});

Route::get('/launch', fn () => redirect('/account'))->middleware('auth');
Route::post('/launch', [PremiumStudioController::class, 'launch'])->middleware(['auth', 'throttle:30,1'])->name('studio.launch');
Route::post('/workspace/enter', [PremiumStudioController::class, 'enter'])->middleware(['auth', 'throttle:60,1'])->name('studio.enter');
Route::get('/workspace/premium', [PremiumStudioController::class, 'asset'])->name('studio.shell');
Route::get('/workspace/access', [PremiumStudioController::class, 'status'])->name('studio.status');
Route::get('/studio/{file?}', [PremiumStudioController::class, 'asset'])->where('file', '.*')->name('studio.asset');
Route::view('/account/change-password', 'paperforma.change-password')->middleware('auth')->name('staff-password.form');
Route::post('/account/change-password', [StaffAccountsController::class, 'changeOwnPassword'])->middleware(['auth', 'throttle:10,1'])->name('staff-password.save');
Route::middleware(['auth', 'verified', PaymentAdmin::class, 'password.confirm', RecentAdminFactor::class])->group(function () {
    Route::post('/admin/users', [StaffAccountsController::class, 'create'])->middleware('throttle:20,1');
    Route::post('/admin/users/{target}/{operation}', [StaffAccountsController::class, 'apply'])->whereNumber('target')
        ->whereIn('operation', ['reset', 'role', 'suspend', 'unsuspend', 'delete', 'revoke', 'compensate'])->middleware('throttle:30,1');
});
