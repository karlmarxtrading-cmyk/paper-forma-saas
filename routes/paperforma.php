<?php

use App\Http\Controllers\HomepageController;
use App\Http\Controllers\PaperFormaController as Portal;
use App\Http\Controllers\PremiumStudioController;
use App\Http\Controllers\StaffAccountsController;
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
Route::middleware('auth')->group(function () {
    Route::get('/premium', [Portal::class, 'premium'])->name('pf.premium');
    Route::get('/upgrade', [Portal::class, 'premium']);
    Route::post('/premium/requests', [Portal::class, 'create'])->middleware('throttle:12,1')->name('pf.request');
    Route::post('/orders', [Portal::class, 'create'])->middleware('throttle:12,1');
    Route::get('/orders/{id}', [Portal::class, 'show'])->whereUuid('id')->name('pf.order');
    Route::post('/orders/{id}/claim', [Portal::class, 'claim'])->whereUuid('id')->middleware('throttle:12,1');
});

Route::get('/launch', fn () => redirect('/account'))->middleware('auth');
Route::post('/launch', [PremiumStudioController::class, 'launch'])->middleware(['auth', 'throttle:30,1'])->name('studio.launch');
Route::post('/workspace/enter', [PremiumStudioController::class, 'enter'])->middleware(['auth', 'throttle:60,1'])->name('studio.enter');
Route::get('/workspace/premium', [PremiumStudioController::class, 'asset'])->name('studio.shell');
Route::get('/workspace/access', [PremiumStudioController::class, 'status'])->name('studio.status');
Route::get('/studio/{file?}', [PremiumStudioController::class, 'asset'])->where('file', '.*')->name('studio.asset');
Route::view('/account/change-password', 'paperforma.change-password')->middleware('auth')->name('staff-password.form');
Route::post('/account/change-password', [StaffAccountsController::class, 'changeOwnPassword'])->middleware(['auth', 'throttle:10,1'])->name('staff-password.save');
