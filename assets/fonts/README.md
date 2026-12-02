# Fonts

The Type Designer tool sets live type in **Replica** and **Replica Mono** (Lineto). The font files
are not in this repository: the Replica Trial licence allows internal testing only and does not
allow distributing or publishing the files, and this repository is public. `.gitignore` keeps
them out.

To use them locally, put these files in this folder:

    ReplicaTrial-Light.otf        ReplicaTrial-LightItalic.otf
    ReplicaTrial-Regular.otf      ReplicaTrial-Italic.otf
    ReplicaTrial-Bold.otf         ReplicaTrial-BoldItalic.otf
    ReplicaTrial-Heavy.otf        ReplicaTrial-HeavyItalic.otf
    Replica-Mono.otf

Without them, Type Designer falls back to Helvetica / the system monospace. For anything public,
use licensed files and update `FONTS` in `js/tools/typedesigner.js` if the names differ.
