<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        foreach (['users', 'studio_credentials'] as $table) {
            Schema::table($table, fn (Blueprint $schema) => $schema->uuid('security_stamp')->nullable());
        }
    }

    public function down(): void
    {
        foreach (['studio_credentials', 'users'] as $table) {
            Schema::table($table, fn (Blueprint $schema) => $schema->dropColumn('security_stamp'));
        }
    }
};
