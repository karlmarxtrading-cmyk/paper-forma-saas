<?php

use App\Http\Controllers\HomepageController;
use App\Http\Controllers\PaperFormaController as Portal;
use App\Http\Controllers\PremiumStudioController;
use App\Http\Controllers\StaffAccountsController;
use Illuminate\Support\Facades\Route;

Route::withoutMiddleware('web')->group(function () {
    Route::get('/', HomepageController::class)->name('home');
    Route::get('/en', HomepageController::class)->name('home.en');
});
Route::redirect('/favicon.ico', '/portal/favicon.ico');
Route::view('/support', 'paperforma.support');
Route::get('/account', [Portal::class, 'account'])->middleware('auth')->name('pf.account');
Route::middleware('auth')->group(function () {
    Route::get('/premium', [Portal::class, 'premium'])->name('pf.premium');
    Route::get('/upgrade', [Portal::class, 'premium']);
    Route::post('/premium/requests', [Portal::class, 'create'])->middleware('throttle:12,1')->name('pf.request');
    Route::post('/orders', [Portal::class, 'create'])->middleware('throttle:12,1');
    Route::get('/orders/{id}', [Portal::class, 'show'])->whereUuid('id')->name('pf.order');
    Route::post('/orders/{id}/claim', [Portal::class, 'claim'])->whereUuid('id')->middleware('throttle:12,1');
});

Route::match(['get', 'post'], '/launch', fn () => redirect('/workspace/premium#/workspace', 303))->middleware('auth');
Route::get('/workspace/premium', [PremiumStudioController::class, 'shell'])->middleware('auth')->name('studio.shell');
Route::get('/workspace/access', [PremiumStudioController::class, 'status'])->name('studio.status');
Route::redirect('/studio', '/workspace/premium#/workspace');
Route::redirect('/studio/index.html', '/workspace/premium#/workspace');
Route::view('/account/change-password', 'paperforma.change-password')->middleware('auth')->name('staff-password.form');
Route::post('/account/change-password', [StaffAccountsController::class, 'changeOwnPassword'])->middleware(['auth', 'throttle:10,1'])->name('staff-password.save');
