import pytest

from tests.guard import cached_languagetool

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def local_tool(application):
    from language_tool_python import LanguageTool

    with cached_languagetool(), LanguageTool("uk-UA") as tool:
        yield tool


@pytest.fixture(autouse=True)
def real_spelling(local_tool, monkeypatch):
    from app.services.spellcheck_service import spell_service

    monkeypatch.setattr(spell_service, "_tool", local_tool)


@pytest.mark.parametrize("route", ["check/fast", "check"])
def test_ukrainian_errors(client, route):
    text = "Це помилкка у текссті. Я люблю україньську мову."
    response = client.post(route, json={"text": text})
    assert response.status_code == 200
    data = response.json()
    result = data if route == "check/fast" else data["result"]
    errors = {}
    for mistake in result["mistakes"]:
        start, length = mistake["offset"], mistake["length"]
        assert 0 <= start < start + length <= len(text)
        errors[text[start:start + length]] = mistake
    expected = ("помилкка", "текссті", "україньську")
    for word in expected:
        assert errors[word]["suggestions"]
        assert errors[word]["message"]
    corrected = result["corrected_text" if route == "check/fast" else "corrected"]
    assert all(word not in corrected for word in expected)


def test_correct_ukrainian(client):
    text = "Я люблю українську мову."
    response = client.post("check/fast", json={"text": text})
    assert response.status_code == 200
    assert response.json()["mistakes"] == []
    assert response.json()["corrected_text"] == text


@pytest.mark.parametrize("text", [
    "🙂 Це помилкка після емодзі.",
    "Це помилкка після слова 🙂.",
    "🙂🙂 Це\tпомилкка\u00a0після табуляції.",
    "Ґанок, Європа, Україна, їжак, об’єкт, п'ять — помилкка.",
    "Cafe\u0301\r\n\r\nЦе помилкка.",
    "Це помилкка.\n\nЩе одна помилкка.",
])
def test_unicode_positions(client, local_tool, text):
    word = "помилкка"
    positions = [pos for pos in range(len(text)) if text.startswith(word, pos)]
    raw = local_tool.check(text)
    assert [m.offset for m in raw if text[m.offset:m.offset + m.error_length] == word] == positions
    data = client.post("check/fast", json={"text": text}).json()
    actual = [m["offset"] for m in data["mistakes"]
              if text[m["offset"]:m["offset"] + m["length"]] == word]
    assert actual == positions
    assert word not in data["corrected_text"]
