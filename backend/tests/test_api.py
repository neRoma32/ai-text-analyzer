import pytest

CHECKS = ("check/fast", "check")
TEXT = "Система добре перевіряє український текст."


@pytest.mark.parametrize("route", CHECKS)
@pytest.mark.parametrize("length,status", [(4999, 200), (5000, 200), (5001, 400)])
def test_length_limit(client, route, length, status):
    text = "ї" * length
    response = client.post(route, json={"text": text})
    assert response.status_code == status
    data = response.json()
    if status == 400:
        assert "5000" in data["detail"]
    elif route == "check/fast":
        assert data["corrected_text"] == text
    else:
        assert data["original_text"] == text
        assert data["char_count"] == length
        assert data["result"]["corrected"] == text


@pytest.mark.parametrize("route", CHECKS)
@pytest.mark.parametrize("payload", [None, {}, {"text": None}, {"text": 42}, {"text": []}])
def test_invalid_input(client, route, payload):
    response = client.post(route) if payload is None else client.post(route, json=payload)
    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"][0] == "body"


@pytest.mark.parametrize("route", CHECKS)
@pytest.mark.parametrize("text", ["", TEXT])
def test_no_mistakes(client, route, text):
    # SpellCheckRequest вимагає рядок, але не задає мінімальної довжини.
    response = client.post(route, json={"text": text})
    assert response.status_code == 200
    data = response.json()
    if route == "check/fast":
        assert data["corrected_text"] == text
        assert data["mistakes"] == []
    else:
        assert data["original_text"] == data["result"]["corrected"] == text
        assert data["result"]["mistakes"] == []
        assert data["word_count"] == len(text.split())
        assert data["char_count"] == len(text)


@pytest.mark.parametrize("route", CHECKS)
def test_mistake_contract(client, route):
    text = "Це помилкка."
    response = client.post(route, json={"text": text})
    assert response.status_code == 200
    data = response.json()
    result = data if route == "check/fast" else data["result"]
    assert result["corrected_text" if route == "check/fast" else "corrected"] == "Це помилка."
    mistake, = result["mistakes"]
    start = mistake["offset"]
    assert text[start:start + mistake["length"]] == "помилкка"
    assert mistake["message"]
    assert mistake["category"] == "Орфографія"
    assert "помилка" in mistake["suggestions"]


def test_mock_analysis(client):
    response = client.post("check", json={"text": TEXT})
    assert response.status_code == 200
    data = response.json()
    assert data["action"] == "check"
    assert data["title"] == "Система добре перевіряє"
    assert data["ai_analysis"] == {
        "style": "Офіційний", "tonality": "Позитивний", "complexity": "B1",
    }
    assert data["result"]["style_improved"] == (
        TEXT + "\n\n[Текст стилістично оптимізовано ШІ-асистентом]"
    )


@pytest.mark.parametrize("action,options,fragment", [
    ("describe", {}, "Цей текст присвячений"),
    ("keywords", {}, "система, перевіряє, український"),
    ("translate", {"target_language": "en"}, "mock translation to English"),
    ("summarize", {"percentage": 40}, "Скорочено до 40%"),
    ("expand", {"percentage": 20}, "Додатковий аналіз (+20%)"),
    ("rewrite", {}, "Сформульовано іншими словами"),
])
def test_mock_actions(client, action, options, fragment):
    response = client.post(action, json={"text": TEXT, **options})
    assert response.status_code == 200
    data = response.json()
    assert data["action"] == action
    assert data["original_text"] == TEXT
    assert data["word_count"] == len(TEXT.split())
    assert data["char_count"] == len(TEXT)
    assert data["error_count"] == 0
    assert fragment in data["processed_text"]
    if action == "translate":
        assert data["corrected_text"] == TEXT


@pytest.mark.parametrize("size", [4999, 5000, 5001])
def test_unicode_limit(client, size):
    text = "ї" * (size - 1) + "🙂"
    checked = client.post("check", json={"text": text})
    assert checked.status_code == (200 if size <= 5000 else 400)
    if size <= 5000:
        assert checked.json()["char_count"] == size
    result = client.post("analyze/file", files={"file": ("sample.txt", text.encode())}).json()
    assert result["total_chars"] == size
    assert result["original_text"] == text[:5000]
    assert result["omitted_chars"] == max(0, size - 5000)


def test_mixed_units_in_match(client, monkeypatch):
    from language_tool_python.match import Match, four_byte_char_positions

    from app.services.spellcheck_service import spell_service

    text = "🙂 A🙂B!"
    # Керована відповідь Java. Перше емодзі перед помилкою, друге всередині.
    def check(source):
        def match(offset, length):
            return Match({
                "rule": {"category": {"id": "SPELLING"}, "id": "TEST", "issueType": "misspelling"},
                "offset": offset, "length": length, "message": "Тест", "sentence": source,
                "context": {"text": source, "offset": offset, "length": length},
                "replacements": [{"value": "ABC"}],
            }, four_byte_char_positions(source))

        actual = match(3, 4)
        assert (actual.offset, actual.error_length) == (2, 4)
        return [actual, match(0, 1), match(10, 1), match(2, 0)]

    monkeypatch.setattr(spell_service._tool, "check", check)
    data = client.post("check/fast", json={"text": text}).json()
    mistake, = data["mistakes"]
    assert (mistake["offset"], mistake["length"]) == (2, 3)
    assert data["corrected_text"] == "🙂 ABC!"
