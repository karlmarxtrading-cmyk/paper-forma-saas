<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('users', fn (Blueprint $table) => $table->boolean('is_owner')->default(false));
        Schema::create('owner_registry', fn (Blueprint $table) => $table->unsignedTinyInteger('id')->primary());
        DB::table('owner_registry')->insert(['id' => 1]);
        Schema::create('owner_events', function (Blueprint $table) {
            $table->id();
            $table->uuid('correlation_id')->index();
            $table->unsignedBigInteger('target_user_id')->nullable()->index();
            $table->unsignedBigInteger('actor_user_id')->nullable();
            $table->boolean('admin_before')->nullable();
            $table->boolean('admin_after')->nullable();
            $table->string('environment', 80);
            $table->string('action', 40);
            $table->string('operator', 40);
            $table->boolean('owner_before')->nullable();
            $table->boolean('owner_after')->nullable();
            $table->timestamp('created_at');
        });
    }

    public function down(): void
    {
        if (DB::table('owner_events')->exists() || DB::table('users')->where('is_owner', true)->exists()) {
            throw new RuntimeException('Preserve owner assignments and audit history. Roll back the application with the additive schema intact.');
        }
        Schema::drop('owner_events');
        Schema::drop('owner_registry');
        Schema::table('users', fn (Blueprint $table) => $table->dropColumn('is_owner'));
    }
};
