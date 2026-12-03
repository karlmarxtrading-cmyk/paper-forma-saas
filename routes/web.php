<?php

use App\Http\Controllers\PaperFormaController;
use Illuminate\Support\Facades\Route;

require __DIR__.'/paperforma.php';
Route::get('/dashboard', [PaperFormaController::class, 'account'])->middleware('auth')->name('dashboard');
require __DIR__.'/settings.php';
