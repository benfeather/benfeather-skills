# saltmarsh

Turns a folder of notes into a small site with a feed.

    python3 -m saltmarsh notes/ site/

Each note is a text file: its first line is the title, the rest is the text. The site gets a page for each note, named after its title, and `feed.txt`, the notes with the newest first. `--feed-limit 20` keeps the feed to the newest 20.

Run the tests with `python3 -m unittest discover tests`.
