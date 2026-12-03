<?php

return [
    'accepted' => ':Attribute harus disetujui.',
    'confirmed' => 'Konfirmasi :attribute tidak cocok.',
    'current_password' => 'Kata sandi saat ini salah.',
    'digits' => ':Attribute harus berisi :digits angka.',
    'email' => 'Masukkan alamat email yang valid.',
    'max' => ['string' => ':Attribute maksimal :max karakter.'],
    'min' => ['string' => ':Attribute minimal :min karakter.'],
    'password' => [
        'letters' => ':Attribute harus memuat setidaknya satu huruf.',
        'mixed' => ':Attribute harus memuat huruf besar dan huruf kecil.',
        'numbers' => ':Attribute harus memuat setidaknya satu angka.',
        'symbols' => ':Attribute harus memuat setidaknya satu simbol.',
        'uncompromised' => 'Kata sandi ini pernah ditemukan dalam kebocoran data. Pilih kata sandi lain.',
    ],
    'required' => ':Attribute wajib diisi.',
    'required_without' => ':Attribute wajib diisi jika :values kosong.',
    'string' => ':Attribute harus berupa teks.',
    'unique' => ':Attribute sudah digunakan.',
    'attributes' => [
        'email' => 'alamat email', 'name' => 'nama', 'password' => 'kata sandi',
        'password_confirmation' => 'konfirmasi kata sandi', 'current_password' => 'kata sandi saat ini',
        'code' => 'kode autentikator', 'recovery_code' => 'kode pemulihan', 'token' => 'token pemulihan',
    ],
];
