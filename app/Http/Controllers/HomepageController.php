<?php

namespace App\Http\Controllers;

use Illuminate\Contracts\View\View;
use Illuminate\Http\Request;

class HomepageController extends Controller
{
    public function __invoke(Request $request): View
    {
        $locale = $request->routeIs('home.en') ? 'en' : 'id';
        app()->setLocale($locale);

        return view('paperforma.home', compact('locale'));
    }
}
