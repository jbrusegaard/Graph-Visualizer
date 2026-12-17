ARG GREMLIN_VERSION
FROM tinkerpop/gremlin-server:${GREMLIN_VERSION}

WORKDIR /opt/gremlin-server

# Copy only our server config into the image's conf directory so the image's
# logback.xml and other defaults stay intact.
COPY gremlin-config/gremlin-server.yaml gremlin-config/tinkergraph-empty.properties /opt/gremlin-server/conf/

EXPOSE 8182
