<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('studio_credentials', function (Blueprint $t) {
            $t->char('digest', 64)->primary();
            $t->string('kind', 8);
            $t->foreignId('user_id')->constrained();
            $t->string('portal_session');
            $t->string('audience');
            $t->dateTime('valid_until')->index();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('studio_credentials');
    }
};
