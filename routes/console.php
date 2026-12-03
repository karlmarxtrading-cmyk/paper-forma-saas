<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Schedule::command('studio:prune-credentials')
    ->everyFiveMinutes()
    ->name('prune-studio-credentials')
    ->withoutOverlapping(10)
    ->onOneServer();
