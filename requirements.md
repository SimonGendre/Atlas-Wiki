I'm looking for a personal, self-hosted Wikipedia with a built-in interactive atlas, minus all the D&D math and desktop app bloat.

Deployment: Self-hosted web app, 100% clientless

Core focus: Lore-first worldbuilding, characters layered on top, journaling to sum up episodes/sessions

Text structure: Heavy long-form writing, deeply nested hierarchies

Linking: Cross-referencing between entries, characters, and resources

Visuals: Annotated maps and images, clickable pins linked directly to entries

Excluded: Desktop clients, tabletop RPG mechanics

In short, I want a clean, browser-based lore engine that treats deeply nested text and clickable maps as first-class citizens, without forcing me to install a client.


I'd like something containerized and stateless. The config files and database are all there is to it. 
There must be 2 views. A global one for redaction, and a current one to see the relative entries to the current one. 
Maps are images with points on top, linked to other entries. 

maybe take journiv/journiv-app as a base and fork from this (essentially add the map feature and linking over a journal app) or make the UI in a similar matter. 


That app will be used for worldbuilding (general world map, region maps, locations, lore, objectives, etc.)

