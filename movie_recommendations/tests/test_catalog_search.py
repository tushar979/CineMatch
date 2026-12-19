import unittest
from unittest.mock import patch

from catalog import Catalog


class CatalogSearchTest(unittest.TestCase):
    def test_exact_title_skips_people_and_genre_requests(self):
        film = {
            "id": 13,
            "title": "The Dark Knight",
            "original_language": "en",
            "popularity": 50,
        }
        with patch("catalog._pages", return_value=[film]), \
                patch("catalog._get") as get, \
                patch.object(Catalog, "_codes", return_value=[]), \
                patch.object(Catalog, "_convert", side_effect=lambda rows: rows):
            results = Catalog("tmdb-key").search("  the dark knight ")

        self.assertEqual(results, [film])
        get.assert_not_called()


if __name__ == "__main__":
    unittest.main()
