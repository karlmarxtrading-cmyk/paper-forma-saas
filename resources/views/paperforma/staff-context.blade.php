@csrf
<input type="hidden" name="staff_form" value="{{ $key }}">
@foreach(request()->only(['email','role','status','tier','sort','page','q','lang']) as $field => $value)
    @if(is_string($value))<input type="hidden" name="filters[{{ $field }}]" value="{{ $value }}">@endif
@endforeach
@if(old('staff_form') === $key && $errors->any())
    @foreach($errors->messages() as $field => $messages)
        <p role="alert" data-error="{{ $field }}">{{ $messages[0] }}</p>
    @endforeach
@endif
